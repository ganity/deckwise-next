use super::*;

mod music;
mod tasks;

const NAMESPACE: &str = "coursewareMediaCanvas.v1";
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reference {
    asset_id: String,
    revision: String,
    label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Draft {
    id: String,
    revision: u64,
    kind: String,
    title: String,
    prompt: String,
    references: Vec<Reference>,
    x: f64,
    y: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Viewport {
    x: f64,
    y: f64,
    zoom: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Document {
    version: u8,
    project_id: String,
    revision: u64,
    viewport: Viewport,
    drafts: Vec<Draft>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    revision: String,
    document: Document,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReadParams {
    session_id: String,
    project_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SetParams {
    session_id: String,
    project_id: String,
    expected_revision: Option<String>,
    document: Document,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Patch {
    title: Option<String>,
    prompt: Option<String>,
    references: Option<Vec<Reference>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EditParams {
    session_id: String,
    project_id: String,
    expected_revision: String,
    draft_id: String,
    expected_draft_revision: u64,
    patch: Patch,
}

fn invalid(message: &str) -> JsonRpcError {
    rpc_err(1002, message, "COURSEWARE_INVALID")
}

fn conflict() -> JsonRpcError {
    rpc_err(
        1008,
        "Media draft changed; reload before editing",
        "COURSEWARE_CONFLICT",
    )
}

fn validate(document: &Document, project_id: &str) -> Result<(), JsonRpcError> {
    let text =
        |value: &str, max: usize| !value.trim().is_empty() && value.encode_utf16().count() <= max;
    let coordinate = |value: f64| value.is_finite() && value.abs() <= 100_000.0;
    let mut ids = std::collections::HashSet::new();
    if document.version != 1
        || document.project_id != project_id
        || !text(project_id, 512)
        || document.revision > MAX_SAFE_INTEGER
        || !coordinate(document.viewport.x)
        || !coordinate(document.viewport.y)
        || !document.viewport.zoom.is_finite()
        || !(0.2..=3.0).contains(&document.viewport.zoom)
        || document.drafts.iter().filter(|draft| !matches!((draft.id.as_str(), draft.kind.as_str()),
            ("deckwise-generator-image", "image") | ("deckwise-generator-video", "video") | ("deckwise-generator-music", "music")
        )).count() > 100
        || document.drafts.iter().any(|draft| {
            let mut references = std::collections::HashSet::new();
            !text(&draft.id, 160)
                || !ids.insert(&draft.id)
                || draft.revision > MAX_SAFE_INTEGER
                || !["image", "video", "music", "sound"].contains(&draft.kind.as_str())
                || !text(&draft.title, 160)
                || draft.prompt.encode_utf16().count() > 16_000
                || !coordinate(draft.x)
                || !coordinate(draft.y)
                || draft.references.len() > 16
                || draft.references.iter().any(|reference| {
                    !text(&reference.asset_id, 512)
                        || !text(&reference.revision, 512)
                        || !text(&reference.label, 512)
                        || !references.insert(&reference.asset_id)
                })
        })
        || serde_json::to_vec(document)
            .map_err(|_| invalid("Invalid canvas"))?
            .len()
            > 2 * 1024 * 1024
    {
        return Err(invalid("Invalid media canvas document"));
    }
    Ok(())
}

fn load(state: &AppState, key: &str, project_id: &str) -> Result<Option<Stored>, JsonRpcError> {
    let stored = state.db.kv_get(NAMESPACE, key).map_err(error)?;
    let stored: Option<Stored> = stored
        .map(serde_json::from_value)
        .transpose()
        .map_err(|_| invalid("Invalid saved media canvas"))?;
    if let Some(stored) = &stored {
        if stored.revision.trim().is_empty() {
            return Err(invalid("Invalid stored canvas revision"));
        }
        validate(&stored.document, project_id)?;
    }
    Ok(stored)
}

fn canvas_workspace(state: &AppState, session_id: &str) -> Result<String, JsonRpcError> {
    let summary = crate::sessions::session_summary(&state.db, session_id)
        .map_err(error)?
        .ok_or_else(|| invalid("Select an existing project task"))?;
    if summary.scheduled_run {
        return Err(invalid("Scheduled runs do not own a media canvas"));
    }
    if let Some(task) = state.db.kv_get(TASK_NAMESPACE, session_id).map_err(error)? {
        if !task["taskType"]
            .as_str()
            .is_some_and(|kind| ["plain", "scene", "import"].contains(&kind))
        {
            return Err(invalid("Unsupported media canvas task"));
        }
    }
    project_workspace(state, session_id)
}

fn chat(state: &AppState, method: &str, params: Value) -> Result<Value, JsonRpcError> {
    let id = params["sessionId"]
        .as_str()
        .ok_or_else(|| invalid("sessionId is required"))?;
    let db = &state.db;
    if method == "courseware.mediaCanvas.chat.owner" {
        return Ok(json!({"parentId": db.kv_get("canvasChat.parent", id).map_err(error)?}));
    }

    canvas_workspace(state, id)?;
    let mut child = db.kv_get("canvasChat.child", id).map_err(error)?;
    if method == "courseware.mediaCanvas.chat.draft" {
        if child.is_none() {
            return Err(invalid("Open the canvas chat before editing its draft"));
        }
        let draft = params["draft"]
            .as_str()
            .filter(|text| text.len() <= 32_768)
            .ok_or_else(|| invalid("Invalid canvas chat draft"))?;
        db.kv_set("canvasChat.draft", id, &json!(draft))
            .map_err(error)?;
        return Ok(json!({"saved": true}));
    }

    let existing = child.as_ref().and_then(Value::as_str);
    let exists = match existing {
        Some(child_id) => crate::sessions::session_summary(db, child_id)
            .map_err(error)?
            .is_some(),
        None => false,
    };
    if !exists {
        let parent = crate::sessions::session_summary(db, id)
            .map_err(error)?
            .ok_or_else(|| invalid("Select an existing project task"))?;
        let session = crate::sessions::create_session_with_options(
            db,
            crate::sessions::SessionCreateOptions {
                title: Some("画布 Chat".into()),
                mode: Some("chat".into()),
                provider_id: parent.provider_id,
                model_id: parent.model_id,
                thinking_level: Some(parent.thinking_level),
                ..Default::default()
            },
        )
        .map_err(error)?;
        db.kv_set("canvasChat.parent", &session.id, &json!(id))
            .map_err(error)?;
        let child_id = json!(session.id);
        db.kv_set("canvasChat.child", id, &child_id)
            .map_err(error)?;
        child = Some(child_id);
    }
    Ok(
        json!({"id": child, "draft": db.kv_get("canvasChat.draft", id).map_err(error)?.unwrap_or(json!(""))}),
    )
}

pub(super) async fn handle(
    state: Arc<Mutex<AppState>>,
    method: &str,
    params: Value,
) -> Result<Value, JsonRpcError> {
    if method == "courseware.mediaCanvas.creative.bind" {
        let state = state.lock().await;
        let scope: crate::db::courseware_projects::media_scope::SubmissionScope =
            serde_json::from_value(params).map_err(|e| invalid(&e.to_string()))?;
        if !scope.valid() || state.db.kv_get(TASK_NAMESPACE, &scope.session_id).map_err(error)?.is_some() {
            return Err(invalid("Invalid creative session"));
        }
        canvas_workspace(&state, &scope.session_id)?;
        let team = json!(scope.team_project_id);
        if let Some(old) = state.db.kv_get("creativeMedia.scope", &scope.session_id).map_err(error)? {
            if old != team {
                return Err(conflict());
            }
        } else {
            state.db.kv_set("creativeMedia.scope", &scope.session_id, &team).map_err(error)?;
        }
        return Ok(json!({"saved": true}));
    }
    if method.starts_with("courseware.mediaCanvas.chat.") {
        let state = state.lock().await;
        return chat(&state, method, params);
    }
    if method.starts_with("courseware.mediaCanvas.music.") {
        return music::handle(state, method, params).await;
    }
    if method.starts_with("courseware.mediaCanvas.image.") {
        return tasks::handle(state, method, params).await;
    }
    let parse_error = |e: serde_json::Error| invalid(&e.to_string());
    let (scope, expected, replacement, edit) = match method {
        "courseware.mediaCanvas.get" => (
            serde_json::from_value::<ReadParams>(params).map_err(parse_error)?,
            None,
            None,
            None,
        ),
        "courseware.mediaCanvas.set" => {
            if !params
                .as_object()
                .is_some_and(|params| params.contains_key("expectedRevision"))
            {
                return Err(invalid("expectedRevision is required"));
            }
            let p: SetParams = serde_json::from_value(params).map_err(parse_error)?;
            (
                ReadParams {
                    session_id: p.session_id,
                    project_id: p.project_id,
                },
                Some(p.expected_revision),
                Some(p.document),
                None,
            )
        }
        "courseware.mediaCanvas.editDraft" => {
            if !params
                .get("patch")
                .and_then(Value::as_object)
                .is_some_and(|patch| {
                    !patch.is_empty() && patch.values().all(|value| !value.is_null())
                })
            {
                return Err(invalid("A nonempty draft patch is required"));
            }
            let p: EditParams = serde_json::from_value(params).map_err(parse_error)?;
            (
                ReadParams {
                    session_id: p.session_id.clone(),
                    project_id: p.project_id.clone(),
                },
                Some(Some(p.expected_revision.clone())),
                None,
                Some(p),
            )
        }
        _ => return Err(invalid("Unsupported media canvas method")),
    };
    let state = state.lock().await;
    let root = canvas_workspace(&state, &scope.session_id)?;
    if scope.project_id != format!("canvas:{}", scope.session_id) {
        return Err(invalid("Canvas must belong to its courseware conversation"));
    }
    if expected.is_some()
        && crate::sessions::session_mode(&state.db, &scope.session_id)
            .map_err(error)?
            .as_deref()
            != Some("agent")
    {
        return Err(rpc_err(
            1003,
            "Media canvas edits require Agent mode",
            "PERMISSION_DENIED",
        ));
    }
    let root = std::fs::canonicalize(root).map_err(|e| error(e.into()))?;
    let key = serde_json::to_string(&(&root, &scope.session_id, &scope.project_id))
        .map_err(parse_error)?;
    let stored = load(&state, &key, &scope.project_id)?;
    let Some(expected) = expected else {
        return Ok(stored.map_or_else(
            || json!({ "revision": null, "document": null }),
            |stored| json!(stored),
        ));
    };
    if stored.as_ref().map(|stored| &stored.revision) != expected.as_ref() {
        return Err(conflict());
    }
    let document = if let Some(edit) = edit {
        let mut document = stored.as_ref().ok_or_else(conflict)?.document.clone();
        let draft = document
            .drafts
            .iter_mut()
            .find(|draft| draft.id == edit.draft_id)
            .ok_or_else(conflict)?;
        if draft.revision != edit.expected_draft_revision {
            return Err(conflict());
        }
        if let Some(title) = edit.patch.title {
            draft.title = title;
        }
        if let Some(prompt) = edit.patch.prompt {
            draft.prompt = prompt;
        }
        if let Some(references) = edit.patch.references {
            draft.references = references;
        }
        draft.revision += 1;
        document.revision += 1;
        document
    } else {
        replacement.ok_or_else(|| invalid("Canvas document is required"))?
    };
    validate(&document, &scope.project_id)?;
    let minimum_revision = stored
        .as_ref()
        .map_or(0, |stored| stored.document.revision + 1);
    if document.revision < minimum_revision {
        return Err(conflict());
    }
    if let Some(stored) = &stored {
        for draft in &document.drafts {
            if let Some(previous) = stored
                .document
                .drafts
                .iter()
                .find(|previous| previous.id == draft.id)
            {
                let content_changed = previous.kind != draft.kind
                    || previous.title != draft.title
                    || previous.prompt != draft.prompt
                    || serde_json::to_value(&previous.references).map_err(parse_error)?
                        != serde_json::to_value(&draft.references).map_err(parse_error)?;
                if draft.kind != previous.kind
                    || draft.revision < previous.revision
                    || (content_changed && draft.revision == previous.revision)
                {
                    return Err(conflict());
                }
            }
        }
    }
    let next = json!({ "revision": uuid::Uuid::new_v4().to_string(), "document": document });
    state.db.kv_set(NAMESPACE, &key, &next).map_err(error)?;
    if state.db.kv_get(NAMESPACE, &key).map_err(error)?.as_ref() != Some(&next) {
        return Err(rpc_err(1000, "Media canvas was not stored", "INTERNAL"));
    }
    Ok(next)
}

#[cfg(test)]
mod tests;
