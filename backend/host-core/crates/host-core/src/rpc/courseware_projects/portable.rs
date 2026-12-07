//! Portable copy/restore use saved parser proofs and persisted session workspaces.
use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Copy {
    export_id: Option<uuid::Uuid>,
    session_id: String,
    job_id: String,
    expected_source_revision: String,
    expected_teaching_revision: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Restore {
    backup_commit_id: Option<uuid::Uuid>,
    working_copy_path: Option<String>,
    session_id: String,
    job_id: String,
    source_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NarrationStage {
    session_id: String,
    source_path: String,
    source_sha256: String,
    project_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LocalMedia {
    session_id: String,
    project_id: String,
    page_id: String,
    action_id: String,
    expected_source_revision: String,
    expected_teaching_revision: String,
}

fn has_portable_files(path: &Path) -> Result<bool, JsonRpcError> {
    if path.file_name().is_none_or(|name| name != "lesson.pptx") {
        return Ok(false);
    }
    let parent = path.parent().unwrap();
    for marker in [
        "lesson.teaching.json",
        ".deckwise/current.json",
        ".deckwise/pending.json",
    ] {
        match std::fs::symlink_metadata(parent.join(marker)) {
            Ok(_) => return Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(error(e.into())),
        }
    }
    Ok(false)
}

pub(super) async fn has_narration(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    let p: NarrationStage = serde_json::from_value(params)
        .map_err(|error| rpc_err(1002, error.to_string(), "INVALID_PARAMS"))?;
    let state = state.lock().await;
    let root = workspace(&state, &p.session_id)?;
    let path = crate::workspace::resolve_in_workspace(Path::new(&root), &p.source_path)
        .map_err(|message| rpc_err(1002, message, "COURSEWARE_INVALID"))?;
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    if has_portable_files(&path)? {
        use crate::courseware::project_commit::ProjectCommitStore;
        let store = ProjectCommitStore::open_in_workspace(Path::new(&root), path.parent().unwrap())
            .map_err(error)?;
        let baseline = store.attachment_baseline(&p.source_sha256).map_err(error)?;
        let project = state
            .db
            .imported_portable_courseware(&root, &baseline)
            .map_err(error)?;
        return Ok(
            json!({"hasNarration":has_saved_narration(project.as_ref().unwrap_or(&baseline.project))}),
        );
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    if has_portable_files(&path)? {
        return Err(rpc_err(
            1002,
            "Portable projects are unavailable on this platform",
            "COURSEWARE_UNSUPPORTED",
        ));
    }
    let project = state
        .db
        .get_courseware_project(&root, &p.project_id)
        .map_err(error)?;
    if project
        .as_ref()
        .is_some_and(|project| project.source.sha256 != p.source_sha256)
    {
        return Err(rpc_err(
            1008,
            "Saved teaching source changed",
            "COURSEWARE_CONFLICT",
        ));
    }
    Ok(json!({"hasNarration":project.as_ref().is_some_and(has_saved_narration)}))
}

pub(super) async fn local_media(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    let p: LocalMedia = serde_json::from_value(params)
        .map_err(|error| rpc_err(1002, error.to_string(), "INVALID_PARAMS"))?;
    let state = state.lock().await;
    let root = workspace(&state, &p.session_id)?;
    let project = state
        .db
        .get_courseware_project(&root, &p.project_id)
        .map_err(error)?
        .ok_or_else(|| rpc_err(1002, "Project is missing", "COURSEWARE_NOT_FOUND"))?;
    if project.source.revision != p.expected_source_revision
        || project.teaching_revision != p.expected_teaching_revision
    {
        return Err(rpc_err(
            1002,
            "Local media view changed",
            "COURSEWARE_CONFLICT",
        ));
    }
    let Some(asset) = state
        .db
        .portable_courseware_media(&root, &p.project_id, &p.page_id, &p.action_id)
        .map_err(error)?
    else {
        return Ok(json!({"media":null}));
    };
    let (path, length) = crate::courseware::snapshot_assets::verify(&state.data_dir, &asset.sha256)
        .map_err(error)?;
    if length != asset.byte_length {
        return Err(rpc_err(
            1002,
            "Local media length differs",
            "COURSEWARE_CONFLICT",
        ));
    }
    Ok(
        json!({"media":{"asset":{"id":asset.id,"sha256":asset.sha256,"mimeType":asset.mime_type},
        "path":path,"byteLength":length,"durationMs":asset.duration_ms}}),
    )
}

const IMPORT_JOURNAL: &str = "portableImportPending.v1";

#[derive(serde::Serialize, Deserialize)]
struct PendingImport {
    id: uuid::Uuid,
    backup: std::path::PathBuf,
    commit: uuid::Uuid,
    sha256: String,
}
impl PendingImport {
    fn path(&self, root: &Path) -> std::path::PathBuf {
        root.join(".deckwise-ppt/imports")
            .join(format!("{}-lesson.pptx", self.id))
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
fn discard_pending(state: &AppState, session: &str, root: &Path) -> anyhow::Result<()> {
    if let Some(record) = state.db.kv_get(IMPORT_JOURNAL, session)? {
        let pending: PendingImport = serde_json::from_value(record)?;
        let path = pending.path(root);
        let task = read_task(&state.db, session)?;
        if task
            .as_ref()
            .and_then(|t| t["importPath"].as_str())
            .map(Path::new)
            != Some(&path)
        {
            let doc = super::source_adoption::document_id(root, &path)?;
            crate::courseware::project_commit::ProjectCommitStore::discard_import(
                root,
                pending.id,
                &pending.sha256,
                &doc,
            )?;
        }
        state.db.kv_delete(IMPORT_JOURNAL, session)?;
    }
    Ok(())
}

pub(super) async fn discard_import(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    let session = params["sessionId"]
        .as_str()
        .ok_or_else(|| rpc_err(1002, "Missing session", "INVALID_PARAMS"))?;
    let state = state.lock().await;
    let root = workspace(&state, session)?;
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    discard_pending(
        &state,
        session,
        &crate::workspace::simple_canonicalize(root).map_err(|e| error(e.into()))?,
    )
    .map_err(error)?;
    Ok(json!({}))
}

// Recover the selected project before parsing: an interrupted commit may have
// temporarily moved lesson.pptx. The renderer cannot supply a filesystem path.
pub(super) async fn prepare_open(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Request {
        session_id: String,
        backup_path: Option<std::path::PathBuf>,
    }
    let p: Request = serde_json::from_value(params)
        .map_err(|e| rpc_err(1002, e.to_string(), "INVALID_PARAMS"))?;
    let workspace = {
        let app = state.lock().await;
        workspace(&app, &p.session_id)?
    };
    let root = Path::new(&workspace);
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    if let Some(backup) = p.backup_path {
        use crate::courseware::project_commit::ProjectCommitStore;
        let destination =
            crate::workspace::simple_canonicalize(root).map_err(|e| error(e.into()))?;
        let backup = crate::workspace::simple_canonicalize(backup).map_err(|e| error(e.into()))?;
        if destination.starts_with(&backup) {
            return Err(rpc_err(
                1002,
                "请在备份文件夹以外的项目中恢复课件",
                "COURSEWARE_INVALID",
            ));
        }
        {
            let app = state.lock().await;
            discard_pending(&app, &p.session_id, &destination).map_err(error)?;
        }
        let selected = backup.clone();
        let files = tokio::task::spawn_blocking(move || -> anyhow::Result<_> {
            ProjectCommitStore::open_backup(&selected.canonicalize()?)?
                .current()?
                .ok_or_else(|| anyhow::anyhow!("备份缺少已提交的课件"))
        })
        .await
        .map_err(|e| error(e.into()))?
        .map_err(error)?;
        let app = state.lock().await;
        let pending = PendingImport {
            id: uuid::Uuid::new_v4(),
            backup,
            commit: files.revision.commit_id,
            sha256: files.revision.source_sha256,
        };
        app.db
            .kv_set(IMPORT_JOURNAL, &p.session_id, &json!(pending))
            .map_err(error)?;
        let path = ProjectCommitStore::import_source(&destination, pending.id, &files.source)
            .map_err(error)?;
        return Ok(json!({"path":path,"commitId":pending.commit,"sha256":pending.sha256}));
    }
    let path = root.join("lesson.pptx");
    if !has_portable_files(&path)? {
        return Err(rpc_err(
            1002,
            "请选择包含教学数据的 DeckWise 整包文件夹作为项目目录",
            "COURSEWARE_INVALID",
        ));
    }
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    {
        crate::courseware::project_commit::ProjectCommitStore::open_in_workspace(root, root)
            .map_err(error)?;
        Ok(json!({"path":path}))
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    Err(rpc_err(
        1002,
        "Portable projects are unavailable on this platform",
        "COURSEWARE_UNSUPPORTED",
    ))
}

pub(super) async fn restore(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    restore_inner(state, params, false).await
}

pub(super) async fn attach(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    restore_inner(state, params, true).await
}

async fn restore_inner(
    state: Arc<Mutex<AppState>>,
    params: Value,
    attach: bool,
) -> Result<Value, JsonRpcError> {
    let p: Restore = serde_json::from_value(params)
        .map_err(|error| rpc_err(1002, error.to_string(), "INVALID_PARAMS"))?;
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let state = state.lock().await;
        let root = workspace(&state, &p.session_id)?;
        state
            .courseware
            .saved_project_seed(&p.job_id, Path::new(&root))
            .map_err(error)?;
        let path = crate::workspace::resolve_in_workspace(Path::new(&root), &p.source_path)
            .map_err(|message| rpc_err(1002, message, "COURSEWARE_INVALID"))?;
        if attach && !has_portable_files(&path)? {
            return Ok(json!({"attached":false}));
        }
        Err(rpc_err(
            1002,
            "Portable project restore is unavailable on this platform",
            "COURSEWARE_UNSUPPORTED",
        ))
    }
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    {
        use crate::courseware::{project_commit::ProjectCommitStore, snapshot_assets};
        use crate::db::courseware_projects::portable::Teaching;
        let mut state = state.lock().await;
        let root = workspace(&state, &p.session_id)?;
        let seed = state
            .courseware
            .saved_project_seed(&p.job_id, Path::new(&root))
            .map_err(error)?;
        let external_backup = p.backup_commit_id.is_some();
        let path = if external_backup {
            if attach || p.working_copy_path.is_none() {
                return Err(rpc_err(
                    1002,
                    "Invalid backup restore",
                    "COURSEWARE_INVALID",
                ));
            }
            crate::workspace::simple_canonicalize(&p.source_path).map_err(|e| error(e.into()))?
        } else {
            crate::workspace::resolve_in_workspace(Path::new(&root), &p.source_path)
                .map_err(|message| rpc_err(1002, message, "COURSEWARE_INVALID"))?
        };
        if let Some(working_path) = &p.working_copy_path {
            let canonical =
                crate::workspace::simple_canonicalize(&root).map_err(|e| error(e.into()))?;
            if attach
                || (!external_backup && path != canonical.join("lesson.pptx"))
                || !Path::new(working_path).starts_with(canonical.join(".deckwise-ppt/imports"))
            {
                return Err(rpc_err(
                    1002,
                    "Invalid portable import destination",
                    "COURSEWARE_INVALID",
                ));
            }
            if external_backup {
                let record = state
                    .db
                    .kv_get(IMPORT_JOURNAL, &p.session_id)
                    .map_err(error)?
                    .ok_or_else(|| rpc_err(1002, "恢复任务已失效", "COURSEWARE_INVALID"))?;
                let pending: PendingImport =
                    serde_json::from_value(record).map_err(|e| error(e.into()))?;
                if pending.path(&canonical) != Path::new(working_path)
                    || pending.backup != path
                    || Some(pending.commit) != p.backup_commit_id
                    || pending.sha256 != seed.sha256
                {
                    return Err(rpc_err(1002, "恢复任务与备份不匹配", "COURSEWARE_INVALID"));
                }
            }
            super::source_adoption::verify_live_path(&root, working_path, &seed, None)
                .map_err(error)?;
        }
        // Retained commit metadata prevents a removed sidecar from silently opening as a plain PPTX.
        if attach && !has_portable_files(&path)? {
            return Ok(json!({"attached":false}));
        }
        if !external_backup && path.file_name().is_none_or(|name| name != "lesson.pptx") {
            return Err(rpc_err(
                1002,
                "A portable lesson.pptx is required",
                "COURSEWARE_INVALID",
            ));
        }
        let mut store = if external_backup {
            ProjectCommitStore::open_backup(&path.canonicalize().map_err(|e| error(e.into()))?)
        } else {
            ProjectCommitStore::open_in_workspace(Path::new(&root), path.parent().unwrap())
        }
        .map_err(error)?;
        if attach {
            let content = store.attachment_baseline(&seed.sha256).map_err(error)?;
            if state
                .db
                .imported_portable_courseware(&root, &content)
                .map_err(error)?
                .is_some()
            {
                state
                    .courseware
                    .bind_restored_project(&p.job_id, Path::new(&root), content.project_uuid, &path)
                    .map_err(error)?;
                return Ok(json!({"attached":true}));
            }
        }
        let files = store.current().map_err(error)?.ok_or_else(|| {
            rpc_err(
                1002,
                "Portable project commit is missing",
                "COURSEWARE_INVALID",
            )
        })?;
        if p.backup_commit_id
            .is_some_and(|id| id != files.revision.commit_id)
        {
            return Err(rpc_err(
                1008,
                "备份在恢复期间已改变，请重新选择",
                "COURSEWARE_CONFLICT",
            ));
        }
        drop(files.source);
        let content = Teaching::parse(&files.teaching, files.revision.commit_id, &seed.sha256)
            .map_err(error)?;
        if seed.project_id.starts_with("portable-")
            && seed.project_id != format!("portable-{}", content.project_uuid)
        {
            return Err(rpc_err(
                1002,
                "Parser belongs to another portable project",
                "COURSEWARE_CONFLICT",
            ));
        }
        // Immutable archives may be retained on failure; no teaching becomes visible until all files verify.
        for asset in &content.media {
            let bytes = store.read_media(asset).map_err(error)?;
            snapshot_assets::archive_bytes(&state.data_dir, &asset.sha256, &bytes)
                .map_err(error)?;
        }
        if let Some(working_path) = &p.working_copy_path {
            let project = state
                .db
                .restore_working_copy(&root, &seed, content, || {
                    if external_backup {
                        let mut task = read_task(&state.db, &p.session_id)?
                            .ok_or_else(|| anyhow::anyhow!("导入任务不存在"))?;
                        anyhow::ensure!(
                            task["taskType"] == "import" && task.get("importPath").is_none(),
                            "导入任务已绑定课件"
                        );
                        task["importPath"] = json!(working_path);
                        state.db.kv_set(TASK_NAMESPACE, &p.session_id, &task)?;
                        state.db.kv_delete(IMPORT_JOURNAL, &p.session_id)?;
                    }
                    Ok(())
                })
                .map_err(error)?;
            return Ok(json!({"project":project}));
        }
        let project = state
            .db
            .restore_portable_courseware_content(&root, &seed, &content)
            .map_err(error)?;
        state
            .courseware
            .bind_restored_project(&p.job_id, Path::new(&root), content.project_uuid, &path)
            .map_err(error)?;
        if attach {
            return Ok(json!({"attached":true}));
        }
        Ok(
            json!({"project":project, "projectUuid":content.project_uuid, "mediaCount":content.media.len()}),
        )
    }
}

pub(super) async fn handle(
    state: Arc<Mutex<AppState>>,
    params: Value,
) -> Result<Value, JsonRpcError> {
    let p: Copy = serde_json::from_value(params)
        .map_err(|error| rpc_err(1002, error.to_string(), "INVALID_PARAMS"))?;
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = (state, p);
        Err(rpc_err(
            1002,
            "Portable project copies are unavailable on this platform",
            "COURSEWARE_UNSUPPORTED",
        ))
    }
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    {
        use crate::courseware::{
            project_commit::ProjectCommitStore, snapshot_assets, source_candidates,
        };
        let state = state.lock().await;
        let root = workspace(&state, &p.session_id)?;
        let seed = state
            .courseware
            .saved_project_seed(&p.job_id, Path::new(&root))
            .map_err(error)?;
        let mut content = state
            .db
            .portable_courseware_content(
                &root,
                &seed,
                &p.expected_source_revision,
                &p.expected_teaching_revision,
            )
            .map_err(error)?;
        if let Some(id) = p.export_id {
            content.project_uuid = id;
        }
        state
            .courseware
            .archive_candidate(&p.job_id, Path::new(&root), &state.data_dir, &seed.sha256)
            .map_err(error)?;
        let source =
            source_candidates::read_archive(&state.data_dir, &seed.sha256).map_err(error)?;
        let data_dir = state.data_dir.clone();
        drop(state);
        tokio::task::spawn_blocking(move || -> anyhow::Result<Value> {
            let path = ProjectCommitStore::create_copy(Path::new(&root), &content, &source, |asset| {
                snapshot_assets::read(&data_dir, &asset.sha256)
            })?;
            Ok(json!({"path":path, "projectUuid":content.project_uuid, "sourceSha256":content.project.source.sha256,
                "teachingRevision":content.project.teaching_revision, "mediaCount":content.media.len()}))
        }).await.map_err(|e| error(e.into()))?.map_err(error)
    }
}

#[cfg(test)]
mod tests;
