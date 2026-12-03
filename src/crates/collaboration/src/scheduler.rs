use super::{
    baseline,
    store::{load, required, save},
    Result,
};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};
use std::path::Path;

// Called inside BEGIN IMMEDIATE. A dispatch reservation survives process death.
pub(super) fn claim(tx: &Transaction<'_>, root: &Path, t: &mut Value) -> Result<bool> {
    if t["state"] != "QUEUED" {
        return Ok(false);
    }
    let id = required(t, "task_id")?;
    let project = required(t, "project")?;
    let parent = t["parent_task_id"].as_str();
    if t["access"] != "read" {
        let mut ancestors = std::collections::HashSet::new();
        let mut ancestor = parent.map(str::to_owned);
        while let Some(id) = ancestor {
            let a = load(tx, &id)?;
            ancestor = a["parent_task_id"].as_str().map(str::to_owned);
            ancestors.insert(id);
        }
        let mut query = tx.prepare(
            "SELECT body FROM tasks WHERE json_extract(body,'$.project')=? ORDER BY rowid",
        )?;
        let mut earlier = true;
        let mut rows = query.query([project])?;
        while let Some(row) = rows.next()? {
            let other: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
            if other["task_id"] == id {
                earlier = false;
                continue;
            }
            if other["access"] == "read" {
                continue;
            }
            let is_parent = other["task_id"]
                .as_str()
                .is_some_and(|p| ancestors.contains(p));
            if !is_parent
                && (held(&other) || (parent.is_none() && earlier && other["state"] == "QUEUED"))
            {
                return Ok(false);
            }
        }
    }
    if let Some(parent_id) = parent {
        let mut p = load(tx, parent_id)?;
        if p["suspended_by"].as_str() != Some(id)
            && !matches!(p["state"].as_str(), Some("EXECUTING" | "REVISING"))
        {
            return Err("Parent session is no longer executing".into());
        }
        if p["suspended_by"].is_null() {
            p["resume_state"] = p["state"].clone();
            p["suspended_by"] = json!(id);
            save(tx, &mut p, "PAUSED")?;
        }
    }
    t["baseline_snapshot"] = baseline::capture(Path::new(project), root)?;
    let revision = t["queued_revision"] == true;
    t["queued_revision"] = Value::Null;
    t["write_reserved"] = json!(t["access"] != "read");
    save(tx, t, if revision { "REVISING" } else { "DISPATCHED" })?;
    Ok(true)
}
fn held(t: &Value) -> bool {
    t["write_reserved"].as_bool().unwrap_or_else(|| {
        matches!(
            t["state"].as_str(),
            Some("EXECUTING" | "DISPATCHED" | "REVISING")
        ) || (t["state"] == "DELIVERY_UNCERTAIN" && t["report"].is_null())
    })
}
pub(super) fn settle_parent(tx: &Transaction<'_>, t: &Value) -> Result<()> {
    if let Some(parent) = t["parent_task_id"].as_str() {
        let mut p = load(tx, parent)?;
        if p["state"] == "PAUSED" && p["suspended_by"] == t["task_id"] {
            p["suspended_by"] = Value::Null;
            let next = if t["state"] == "COMPLETED" {
                p["resume_state"].as_str().unwrap_or("EXECUTING").to_owned()
            } else {
                p["error"] = json!("Child task stopped before acceptance");
                "PAUSED".into()
            };
            save(tx, &mut p, &next)?;
        }
    }
    Ok(())
}
pub(super) fn prompt(t: &Value, revision: bool) -> String {
    let id = t["task_id"].as_str().unwrap_or_default();
    let work = if revision { &t["revision"] } else { &t["task"] };
    let contract = json!({"task_id":id,"access":t["access"],"on_completion":"MUST call submit_result with this task_id and the structured report before ending this turn","on_blocker":"call report_blocker"});
    format!("Synapse Task {id}\n{}\nAcceptance: {}\n{}\n<synapse_return_contract>{contract}</synapse_return_contract>",work.as_str().unwrap_or_default(),t["acceptance"],if t["access"]=="read"{"Read-only analysis. Do not change project files."}else{"Only edit the approved task scope."})
}
pub(super) fn canonical_project(project: &str) -> Result<String> {
    let path = Path::new(project).canonicalize()?;
    if !path.is_dir() {
        return Err("Project directory unavailable".into());
    }
    if std::path::MAIN_SEPARATOR == '\\' {
        Ok(path
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_lowercase())
    } else {
        Ok(path.to_string_lossy().into_owned())
    }
}
pub(super) fn queued(tx: &Transaction<'_>, actor: &Value) -> Result<Vec<Value>> {
    let mut q=tx.prepare("SELECT body FROM tasks WHERE json_extract(body,'$.state')='QUEUED' AND json_extract(body,'$.project')=? ORDER BY rowid")?;
    let mut list = Vec::new();
    let mut rows = q.query(params![actor["project"].as_str()])?;
    while let Some(row) = rows.next()? {
        let v: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if super::same(&v["origin"], actor)
            || (v["queued_revision"] == true && super::same(&v["reviewer"], actor))
        {
            list.push(json!({"task_id":v["task_id"],"target":v["executor"]["client"]}));
        }
    }
    Ok(list)
}
