use super::{
    baseline, privacy,
    store::{load, same, save},
    Result,
};
use rusqlite::Transaction;
use serde_json::{json, Value};
use std::path::Path;

pub(super) fn submit(
    tx: &Transaction<'_>,
    root: &Path,
    project: &str,
    t: &mut Value,
    p: &Value,
) -> Result<&'static str> {
    for child in t["children"].as_array().into_iter().flatten() {
        if load(tx, child.as_str().ok_or("Invalid child ID")?)?["state"] != "COMPLETED" {
            return Err("Child handoff has not passed final acceptance".into());
        }
    }
    let after = baseline::capture(Path::new(project), root)?;
    t["scoped_diff"] = baseline::diff(Path::new(project), &t["baseline_snapshot"], &after)?;
    privacy::local(root, &mut t["scoped_diff"]);
    t["write_reserved"] = json!(false);
    t["submitted_snapshot"] = after;
    t["report"] = p["report"].clone();
    t["evidence"] = p["evidence"].clone();
    if t["executor"]["client"] == "codex"
        && t["receipt"].is_object()
        && p["evidence"]["model"].is_string()
    {
        t["receipt"]["accepted_model"] = p["evidence"]["model"].clone();
    }
    t["model_status"] = p["model_status"].clone();
    save(tx, t, "RESULT_RECEIVED")?;
    let changed_read = t["access"] == "read"
        && t["scoped_diff"]["files"]
            .as_array()
            .is_some_and(|v| !v.is_empty());
    let stage = if changed_read {
        t["error"] =
            json!("Workspace changed during read-only analysis; attribution requires review");
        "PAUSED"
    } else if t["model_status"] == "MISMATCH" {
        t["error"] = json!("Native execution evidence differs from the requested model or effort");
        "FAILED"
    } else if t["model_status"] == "UNVERIFIED"
        && (t["model_request"]["model"].is_string() || t["model_request"]["effort"].is_string())
    {
        t["error"] = json!("The requested model or effort lacks native execution evidence");
        "PAUSED"
    } else if t["review"] == false {
        "COMPLETED"
    } else {
        "RESULT_RECEIVED"
    };
    Ok(
        if t["wait_mode"] == "async"
            || (t["review"] != false && !same(&t["reviewer"], &t["origin"]))
        {
            t["after_wake"] = json!(stage);
            t["wake_status"] = json!("PENDING");
            "DELIVERY_UNCERTAIN"
        } else {
            stage
        },
    )
}
