use super::Backend;
use crate::service::fair::Fair;
use agent_hud_runtime::{open_cached_session, CachedOpen};
use serde_json::{json, Value};
use std::{path::Path, sync::PoisonError};

pub(super) fn open(
    backend: &Fair<Backend>,
    snapshot: &Value,
    root: &Path,
    request: &Value,
    demo: bool,
) -> Result<Value, String> {
    let id = request["id"].as_str().ok_or("Missing session")?;
    let target = request["target"].as_str().ok_or("Missing target client")?;
    if request["task_id"].is_null() {
        if indexed(snapshot, target, id, None).is_none() {
            return Err("Unknown target session".into());
        }
        return backend
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .runtime
            .request("open_session", json!({"id":id}));
    }
    let project = synapse_collaboration::dispatch::verified_executor_project(root, request)
        .map_err(|e| e.to_string())?;
    if !synapse_collaboration::auto_open_session(root, None).unwrap_or(false) {
        return Ok(json!({"opened":false}));
    }
    let scoped = Some(project.as_str());
    if let Some(opened) = open_indexed(snapshot, target, id, scoped, demo) {
        return Ok(opened);
    }
    if snapshot["sessions"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|row| {
            row["source"] == target
                && row["id"]
                    .as_str()
                    .is_some_and(|index_id| native_id(target, index_id) == id)
        })
        && indexed(snapshot, target, id, scoped).is_none()
    {
        return Ok(json!({"opened":false}));
    }
    if target == "codex" {
        let opened = !demo && agent_hud_runtime::open_codex_thread(id).unwrap_or(false);
        return Ok(json!({"opened":opened}));
    }
    // Other clients only open an exact native target they publish.
    let refreshed = backend
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .runtime
        .request("request_snapshot", json!({}))
        .ok();
    Ok(refreshed
        .as_ref()
        .and_then(|latest| open_indexed(latest, target, id, scoped, demo))
        .unwrap_or(json!({"opened":false})))
}

fn open_indexed(
    snapshot: &Value,
    target: &str,
    id: &str,
    project: Option<&str>,
    demo: bool,
) -> Option<Value> {
    let index_id = indexed(snapshot, target, id, project)?;
    match open_cached_session(snapshot, index_id, demo) {
        CachedOpen::Done(Ok(opened)) => Some(opened),
        _ => None,
    }
}

fn indexed<'a>(
    snapshot: &'a Value,
    target: &str,
    id: &str,
    project: Option<&str>,
) -> Option<&'a str> {
    snapshot["sessions"].as_array()?.iter().find_map(|row| {
        let index_id = row["id"].as_str()?;
        let matches = match project {
            None => index_id == id,
            Some(project) => {
                native_id(target, index_id) == id
                    && row["cwd"]
                        .as_str()
                        .or(row["project"].as_str())
                        .and_then(|path| {
                            agent_hud_runtime::delivery::project_key(Path::new(path)).ok()
                        })
                        .as_deref()
                        == Some(project)
            }
        };
        (row["source"] == target && matches).then_some(index_id)
    })
}

fn native_id<'a>(target: &str, id: &'a str) -> &'a str {
    let prefix = format!("{target}:");
    let bare = id.strip_prefix(&prefix).unwrap_or(id);
    bare.strip_suffix(":main").unwrap_or(bare)
}
