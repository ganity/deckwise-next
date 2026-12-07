use super::super::scene_images::assets::ImageAsset;
use super::super::scene_images::{
    canvas_reference as scene_reference, ImageRequest, ReferenceImage,
};
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use crate::db::courseware_projects::tts::{Phase, RejectedRequest, TaskRef};

mod assets;

const JOURNAL: &str = "coursewareMediaCanvasImages.v1";
const MAX_INTENTS: usize = 300;
const MAX_REFERENCES: usize = 4;
const MAX_REFERENCE_BYTES: usize = 12 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Params {
    session_id: String,
    principal_key: String,
    intent_id: Option<String>,
    expected_revision: Option<String>,
    draft_id: Option<String>,
    expected_draft_revision: Option<u64>,
    model: Option<String>,
    parameters: Option<Value>,
    task_ref: Option<TaskRef>,
    asset: Option<ImageAsset>,
    bytes_base64: Option<String>,
    mime_type: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    rejected_request: Option<RejectedRequest>,
    reference_index: Option<usize>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Intent {
    intent_id: String,
    draft: Draft,
    request: ImageRequest,
    idempotency_key: String,
    request_hash: String,
    phase: Phase,
    task_ref: Option<TaskRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    submission_scope: Option<crate::db::courseware_projects::media_scope::SubmissionScope>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    asset: Option<ImageAsset>,
}

fn id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value != "."
        && value != ".."
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

impl Intent {
    fn validate(&self) -> Result<(), JsonRpcError> {
        if self.phase == Phase::Rejected && self.submission_scope.is_none() {
            return Err(invalid("Rejected request has no submission scope"));
        }
        let sample = Document {
            version: 1,
            project_id: "validation".into(),
            revision: 0,
            viewport: Viewport {
                x: 0.0,
                y: 0.0,
                zoom: 1.0,
            },
            drafts: vec![self.draft.clone()],
        };
        super::validate(&sample, "validation")?;
        let references = self.request.references();
        if !id(&self.intent_id)
            || self.draft.kind != "image"
            || self.request.kind != "image"
            || !id(&self.request.model)
            || self.request.input != self.draft.prompt
            || self.request.input.trim().is_empty()
            || self.request.input.encode_utf16().count() > 4000
            || references.len() > MAX_REFERENCES
            || references.len() != self.draft.references.len()
            || !self.request.reference_images.is_empty()
                && (self.request.reference_image.is_some() || references.len() < 2)
            || references.iter().zip(&self.draft.references).any(|(reference, draft)| {
                !reference.valid() || reference.byte_length > 8 * 1024 * 1024 || reference.sha256 != draft.revision
            })
            || references.iter().map(|reference| reference.byte_length).sum::<usize>() > MAX_REFERENCE_BYTES
            || uuid::Uuid::parse_str(&self.idempotency_key).is_err()
            || self.request_hash != self.request.hash()
            || (self.phase == Phase::Submitted) != self.task_ref.is_some()
            || self
                .submission_scope
                .as_ref()
                .is_some_and(|scope| !scope.valid() || self.phase == Phase::Prepared)
            || self.task_ref.as_ref().is_some_and(|task| {
                !id(&task.task_id)
                    || task.idempotency_key != self.idempotency_key
                    || task.request_hash != self.request_hash
            })
            || self.asset.as_ref().is_some_and(|asset| {
                !asset.valid()
                    || self.phase != Phase::Submitted
                    || self.task_ref.as_ref() != Some(&asset.task_ref)
            })
        {
            return Err(invalid("Invalid saved canvas image intent"));
        }
        Ok(())
    }

    fn current(&self, canvas: Option<&Stored>) -> bool {
        canvas
            .and_then(|canvas| {
                canvas
                    .document
                    .drafts
                    .iter()
                    .find(|draft| draft.id == self.draft.id)
            })
            .is_some_and(|draft| {
                draft.revision == self.draft.revision
                    && draft.kind == self.draft.kind
                    && draft.prompt == self.draft.prompt
                    && draft.title == self.draft.title
                    && serde_json::to_value(&draft.references).ok()
                        == serde_json::to_value(&self.draft.references).ok()
            })
    }

    fn view(&self, canvas: Option<&Stored>) -> Value {
        json!({ "intent": self, "current": self.current(canvas) })
    }
}

fn load(state: &AppState, key: &str) -> Result<Vec<Intent>, JsonRpcError> {
    let Some(value) = state.db.kv_get(JOURNAL, key).map_err(error)? else {
        return Ok(Vec::new());
    };
    let intents: Vec<Intent> =
        serde_json::from_value(value).map_err(|_| invalid("Invalid canvas image journal"))?;
    if intents.len() > MAX_INTENTS {
        return Err(invalid("Canvas image journal exceeds limits"));
    }
    let mut ids = std::collections::HashSet::new();
    let mut keys = std::collections::HashSet::new();
    for intent in &intents {
        intent.validate()?;
        if !ids.insert(&intent.intent_id) || !keys.insert(&intent.idempotency_key) {
            return Err(invalid("Duplicate canvas image intent"));
        }
    }
    Ok(intents)
}

fn creative_key(state: &AppState, session_id: &str, key: &str, intent_id: &str) -> Result<Option<String>, JsonRpcError> {
    let creative = state.db.kv_get("creativeMedia.scope", session_id).map_err(error)?.is_some();
    creative.then(|| serde_json::to_string(&(key, intent_id)).map_err(|e| error(e.into()))).transpose()
}

fn load_creative(state: &AppState, key: &str) -> Result<Option<Intent>, JsonRpcError> {
    let Some(value) = state.db.kv_get("coursewareCreativeImage.v1", key).map_err(error)? else {
        return Ok(None);
    };
    let intent: Intent = serde_json::from_value(value).map_err(|_| invalid("Invalid creative image intent"))?;
    intent.validate()?;
    Ok(Some(intent))
}

fn canvas_reference(
    state: &AppState,
    root: &str,
    session_id: &str,
    principal_key: &str,
    asset_id: &str,
    sha256: &str,
) -> Result<(ReferenceImage, std::path::PathBuf, Value), JsonRpcError> {
    if asset_id.strip_prefix("canvas-upload:") == Some(sha256) && hash(sha256) {
        let key = serde_json::to_string(&(root, session_id, principal_key, sha256))
            .map_err(|e| error(e.into()))?;
        let asset = state.db.kv_get("coursewareMediaCanvasUploads.v1", &key).map_err(error)?
            .ok_or_else(|| invalid("Canvas upload is unavailable in this task"))?;
        let reference: ReferenceImage = serde_json::from_value(json!({
            "sha256": asset["sha256"], "mimeType": asset["mimeType"], "byteLength": asset["byteLength"]
        })).map_err(|e| error(e.into()))?;
        let (path, length) = crate::courseware::snapshot_assets::verify(&state.data_dir, sha256).map_err(error)?;
        if length != reference.byte_length as u64 {
            return Err(invalid("Canvas reference length changed"));
        }
        return Ok((reference, path, asset));
    }
    if let Some(intent_id) = asset_id.strip_prefix("canvas-image:") {
        if !id(intent_id) || !hash(sha256) {
            return Err(invalid("Invalid canvas image reference"));
        }
        let key = serde_json::to_string(&(root, session_id, principal_key))
            .map_err(|e| error(e.into()))?;
        if let Some(creative) = creative_key(state, session_id, &key, intent_id)? {
            if let Some(intent) = load_creative(state, &creative)? {
                return assets::reference(state, &intent, sha256);
            }
        }
        let intent = load(state, &key)?.into_iter()
            .find(|intent| intent.intent_id == intent_id)
            .ok_or_else(|| invalid("Canvas reference must be an owned archived PNG or JPEG"))?;
        return assets::reference(state, &intent, sha256);
    }
    scene_reference(state, root, session_id, principal_key, asset_id, sha256)
}

fn save(state: &AppState, key: &str, creative: Option<&str>, intents: &[Intent]) -> Result<(), JsonRpcError> {
    let (namespace, key, value) = if let Some(key) = creative {
        let intent = intents.first().filter(|_| intents.len() == 1).ok_or_else(|| invalid("Invalid creative image scope"))?;
        ("coursewareCreativeImage.v1", key, serde_json::to_value(intent))
    } else {
        (JOURNAL, key, serde_json::to_value(intents))
    };
    let value = value.map_err(|e| error(e.into()))?;
    state.db.kv_set(namespace, key, &value).map_err(error)?;
    if state.db.kv_get(namespace, key).map_err(error)?.as_ref() != Some(&value) {
        return Err(invalid("Canvas image intent was not stored"));
    }
    state.db.source_adoption_barrier().map_err(error)
}

pub(super) async fn handle(
    state: Arc<Mutex<AppState>>,
    method: &str,
    params: Value,
) -> Result<Value, JsonRpcError> {
    let mut fields = vec!["sessionId", "principalKey"];
    match method {
        "courseware.mediaCanvas.image.prepare" => {
            fields.extend([
            "intentId",
            "expectedRevision",
            "draftId",
            "expectedDraftRevision",
            "model",
            ]);
            if params.get("parameters").is_some() {
                fields.push("parameters");
            }
        }
        "courseware.mediaCanvas.image.list" => {}
        "courseware.mediaCanvas.image.reference.import" =>
            fields.extend(["bytesBase64", "mimeType", "width", "height"]),
        "courseware.mediaCanvas.image.get"
        | "courseware.mediaCanvas.image.begin"
        | "courseware.mediaCanvas.image.asset.get" => fields.push("intentId"),
        "courseware.mediaCanvas.image.reference" => {
            fields.push("intentId");
            if params.get("referenceIndex").is_some() {
                fields.push("referenceIndex");
            }
        }
        "courseware.mediaCanvas.image.bind" => fields.extend(["intentId", "taskRef"]),
        "courseware.mediaCanvas.image.reject" => fields.extend(["intentId", "rejectedRequest"]),
        "courseware.mediaCanvas.image.asset.stage"
        | "courseware.mediaCanvas.image.asset.restore" => {
            fields.extend(["intentId", "asset", "bytesBase64"])
        }
        _ => return Err(invalid("Unsupported canvas image operation")),
    }
    if !params.as_object().is_some_and(|object| {
        object.len() == fields.len()
            && fields
                .iter()
                .all(|field| object.get(*field).is_some_and(|value| !value.is_null()))
    }) {
        return Err(invalid("Invalid canvas image parameters"));
    }
    let p: Params =
        serde_json::from_value(params).map_err(|_| invalid("Invalid canvas image parameters"))?;
    if !id(&p.session_id) || !hash(&p.principal_key) {
        return Err(invalid("Invalid canvas image scope"));
    }
    let state = state.lock().await;
    let root = project_workspace(&state, &p.session_id)?;
    let root = std::fs::canonicalize(root).map_err(|e| error(e.into()))?;
    let root_text = root
        .to_str()
        .ok_or_else(|| invalid("Invalid workspace encoding"))?;
    let project_id = format!("canvas:{}", p.session_id);
    let canvas_key =
        serde_json::to_string(&(&root, &p.session_id, &project_id)).map_err(|e| error(e.into()))?;
    let key = serde_json::to_string(&(&root, &p.session_id, &p.principal_key))
        .map_err(|e| error(e.into()))?;
    if method == "courseware.mediaCanvas.image.reference.import" {
        super::canvas_workspace(&state, &p.session_id)?;
        let encoded = p.bytes_base64.as_deref().filter(|v| v.len() <= 11_184_812)
            .ok_or_else(|| invalid("Reference image is too large"))?;
        let bytes = STANDARD.decode(encoded).map_err(|_| invalid("Invalid reference image"))?;
        let mime = p.mime_type.as_deref().unwrap_or_default();
        let valid_signature = match mime {
            "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
            _ => false,
        };
        let size_ok = |n: Option<u32>| n.is_some_and(|n| (1..=4096).contains(&n));
        if !valid_signature || bytes.len() > 8 * 1024 * 1024 || !size_ok(p.width) || !size_ok(p.height) {
            return Err(invalid("Invalid reference image"));
        }
        let sha256 = hex::encode(Sha256::digest(&bytes));
        crate::courseware::snapshot_assets::archive_bytes(&state.data_dir, &sha256, &bytes).map_err(error)?;
        let upload_key = serde_json::to_string(&(root_text, &p.session_id, &p.principal_key, &sha256))
            .map_err(|e| error(e.into()))?;
        state.db.kv_set("coursewareMediaCanvasUploads.v1", &upload_key, &json!({
            "sha256": sha256, "mimeType": mime, "byteLength": bytes.len(), "width": p.width, "height": p.height
        })).map_err(error)?;
        return Ok(json!({"assetId": format!("canvas-upload:{sha256}"), "revision": sha256}));
    }
    let canvas = super::load(&state, &canvas_key, &project_id)?;
    if method == "courseware.mediaCanvas.image.list" {
        let intents = load(&state, &key)?;
        return Ok(
            json!({ "intents": intents.iter().map(|intent| intent.view(canvas.as_ref())).collect::<Vec<_>>() }),
        );
    }
    let intent_id = p
        .intent_id
        .as_deref()
        .filter(|value| id(value))
        .ok_or_else(|| invalid("Invalid canvas intent ID"))?;
    let creative = creative_key(&state, &p.session_id, &key, intent_id)?;
    let mut intents = if let Some(target) = &creative {
        if let Some(intent) = load_creative(&state, target)? {
            vec![intent]
        } else {
            load(&state, &key)?.into_iter().filter(|intent| intent.intent_id == intent_id).collect()
        }
    } else {
        load(&state, &key)?
    };
    if matches!(
        method,
        "courseware.mediaCanvas.image.prepare" | "courseware.mediaCanvas.image.begin"
    ) {
        super::canvas_workspace(&state, &p.session_id)?;
        if crate::sessions::session_mode(&state.db, &p.session_id)
            .map_err(error)?
            .as_deref()
            != Some("agent")
        {
            return Err(rpc_err(
                1003,
                "Canvas generation requires Agent mode",
                "PERMISSION_DENIED",
            ));
        }
    }
    if method == "courseware.mediaCanvas.image.prepare" {
        let canvas = canvas.as_ref().ok_or_else(conflict)?;
        let draft = canvas
            .document
            .drafts
            .iter()
            .find(|draft| Some(&draft.id) == p.draft_id.as_ref())
            .ok_or_else(conflict)?;
        if Some(&canvas.revision) != p.expected_revision.as_ref()
            || Some(draft.revision) != p.expected_draft_revision
        {
            return Err(conflict());
        }
        if draft.kind != "image"
            || draft.references.len() > MAX_REFERENCES
            || draft.prompt.trim().is_empty()
            || draft.prompt.encode_utf16().count() > 4000
        {
            return Err(invalid("Image generation requires a nonempty prompt up to 4000 characters and up to four reference images"));
        }
        let model = p
            .model
            .filter(|model| id(model))
            .ok_or_else(|| invalid("Invalid image model"))?;
        let mut references = draft.references.iter().map(|reference| {
            canvas_reference(
                &state, root_text, &p.session_id, &p.principal_key,
                &reference.asset_id, &reference.revision,
            ).map(|(reference, _, _)| reference)
        }).collect::<Result<Vec<_>, _>>()?;
        if references.iter().any(|reference| reference.byte_length > 8 * 1024 * 1024)
            || references.iter().map(|reference| reference.byte_length).sum::<usize>() > MAX_REFERENCE_BYTES
        {
            return Err(invalid("Reference images must be at most 8 MiB each and 12 MiB total"));
        }
        let existing = intents.iter().find(|intent| intent.intent_id == intent_id);
        if let Some(parameters) = p.parameters.as_ref() {
            if !parameters.as_object().is_some_and(|object| !object.is_empty() && object.iter().all(|(key, value)|
                matches!(key.as_str(), "size" | "image_size" | "resolution" | "aspect_ratio")
                    && value.as_str().is_some_and(|value| !value.is_empty() && value.len() <= 32 && !value.chars().any(char::is_control))
            )) {
                return Err(invalid("Invalid canvas image output settings"));
            }
            if existing.is_some_and(|intent| intent.request.parameters.as_ref() != Some(parameters)) {
                return Err(conflict());
            }
        }
        let parameters = p.parameters.or_else(|| existing
            .map(|intent| intent.request.parameters.clone())
            .unwrap_or_else(|| if creative.is_some() { None } else { Some(ImageRequest::default_parameters(false)) }));
        let request = ImageRequest {
            parameters,
            kind: "image".into(),
            model,
            input: draft.prompt.clone(),
            reference_image: if references.len() == 1 { references.pop() } else { None },
            reference_images: references,
        };
        if let Some(existing) = existing {
            if existing.draft.id != draft.id
                || existing.draft.revision != draft.revision
                || existing.request_hash != request.hash()
                || !existing.current(Some(canvas))
            {
                return Err(conflict());
            }
            return Ok(existing.view(Some(canvas)));
        }
        if intents.len() >= MAX_INTENTS {
            return Err(invalid("Canvas image journal is full"));
        }
        let intent = Intent {
            intent_id: intent_id.into(),
            draft: draft.clone(),
            request_hash: request.hash(),
            request,
            idempotency_key: uuid::Uuid::new_v4().to_string(),
            phase: Phase::Prepared,
            task_ref: None,
            submission_scope: None,
            asset: None,
        };
        intent.validate()?;
        let view = intent.view(Some(canvas));
        intents.push(intent);
        save(&state, &key, creative.as_deref(), &intents)?;
        return Ok(view);
    }
    let index = intents
        .iter()
        .position(|intent| intent.intent_id == intent_id)
        .ok_or_else(|| {
            rpc_err(
                1007,
                "Canvas image intent not found",
                "COURSEWARE_NOT_FOUND",
            )
        })?;
    if matches!(
        method,
        "courseware.mediaCanvas.image.asset.stage" | "courseware.mediaCanvas.image.asset.restore"
    ) {
        assets::stage(
            &state,
            &mut intents[index],
            p.asset.ok_or_else(|| invalid("Image asset is required"))?,
            &p.bytes_base64
                .ok_or_else(|| invalid("Image bytes are required"))?,
            method == "courseware.mediaCanvas.image.asset.restore",
        )?;
        save(&state, &key, creative.as_deref(), &intents)?;
        return assets::files(&state, &intents[index], canvas.as_ref());
    }
    if method == "courseware.mediaCanvas.image.asset.get" {
        return assets::files(&state, &intents[index], canvas.as_ref());
    }
    let intent = &mut intents[index];
    if method == "courseware.mediaCanvas.image.reference" {
        let index = p.reference_index.unwrap_or_default();
        let reference = intent
            .draft
            .references
            .get(index)
            .ok_or_else(|| invalid("Image intent has no reference at this index"))?;
        let (actual, path, asset) = canvas_reference(
            &state,
            root_text,
            &p.session_id,
            &p.principal_key,
            &reference.asset_id,
            &reference.revision,
        )?;
        if intent.request.references().get(index) != Some(&actual) {
            return Err(conflict());
        }
        return Ok(json!({ "path": path, "reference": actual, "asset": asset }));
    }
    if method == "courseware.mediaCanvas.image.begin" {
        if (creative.is_none() && !intent.current(canvas.as_ref())) || intent.phase != Phase::Prepared {
            return Err(conflict());
        }
        for reference in &intent.draft.references {
            canvas_reference(
                &state,
                root_text,
                &p.session_id,
                &p.principal_key,
                &reference.asset_id,
                &reference.revision,
            )?;
        }
        intent.submission_scope = Some(
            state
                .db
                .courseware_media_submission_scope(&p.session_id)
                .map_err(error)?,
        );
        intent.phase = Phase::SubmissionUnknown;
    } else if method == "courseware.mediaCanvas.image.reject" {
        let rejected = p
            .rejected_request
            .ok_or_else(|| invalid("Missing rejected request"))?;
        if intent.phase != Phase::SubmissionUnknown
            || intent.task_ref.is_some()
            || intent.idempotency_key != rejected.idempotency_key
            || intent.request_hash != rejected.request_hash
            || !intent
                .submission_scope
                .as_ref()
                .is_some_and(|scope| creative.is_some() || scope.team_project_id.is_some())
        {
            return Err(conflict());
        }
        intent.phase = Phase::Rejected;
        intent.validate()?;
    } else if let Some(task) = p.task_ref {
        if !matches!(intent.phase, Phase::SubmissionUnknown | Phase::Submitted)
            || intent.task_ref.as_ref().is_some_and(|old| old != &task)
        {
            return Err(conflict());
        }
        intent.task_ref = Some(task);
        intent.phase = Phase::Submitted;
        intent.validate()?;
    }
    // A creative turn binds its own immutable draft. Later turns may replace the composer draft.
    let mut view = intent.view(canvas.as_ref());
    if creative.is_some() {
        view["current"] = json!(true);
    }
    if method != "courseware.mediaCanvas.image.get" {
        save(&state, &key, creative.as_deref(), &intents)?;
    }
    Ok(view)
}

#[cfg(test)]
mod assets_tests;
#[cfg(test)]
mod reference_tests;
#[cfg(test)]
mod tests;
