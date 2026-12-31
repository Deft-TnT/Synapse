use super::store::{load, now, read_settings, required, save};
use super::{same, scheduler::canonical_project, Result, AGENTS};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};
use std::path::Path;
use uuid::Uuid;

pub(super) fn create(tx: &Transaction<'_>, root: &Path, actor: &Value, p: &Value) -> Result<Value> {
    let agent = required(actor, "client")?;
    let project = required(actor, "project")?;
    let mid = p["message_id"].as_str().unwrap_or("");
    let target = required(p, "target")?;
    if target == agent || !AGENTS.contains(&target) || mid.is_empty() {
        return Err("Invalid delegation or missing message ID".into());
    }
    if agent != "synapse" && actor["sessionId"].as_str().is_some_and(|s| !s.is_empty()) {
        let local:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE
            json_extract(body,'$.origin.client')='synapse' AND json_extract(body,'$.project')=?1
            AND json_extract(body,'$.executor.client')=?2 AND json_extract(body,'$.executor.sessionId')=?3
            AND json_extract(body,'$.state') IN ('EXECUTING','WAITING_APPROVAL','PAUSED','DELIVERY_UNCERTAIN'))",
            (project,agent,actor["sessionId"].as_str().unwrap_or_default()),|r|r.get(0))?;
        if local {
            return Err("直问仅限已选客户端，请勿再次委派。".into());
        }
    }
    let continuation = if p["continue_task_id"].is_string() {
        super::continuation::lookup(tx, actor, p)?
    } else {
        Value::Null
    };
    super::visible::validate(p, agent, &continuation)?;
    let id = Uuid::new_v4().to_string();
    let mut chain = json!([agent]);
    let mut final_owner = actor.clone();
    if let Some(parent) = p["parent_task_id"].as_str() {
        let parent = load(tx, parent)?;
        if parent["origin"]["client"] == "synapse"
            || !same(&parent["executor"], actor)
            || parent["project"] != project
            || !matches!(parent["state"].as_str(), Some("EXECUTING" | "REVISING"))
        {
            return Err("Parent task is not executing in this session".into());
        }
        chain = parent["chain"].clone();
        final_owner = parent["final_owner"].clone();
    }
    if chain
        .as_array()
        .is_none_or(|a| a.contains(&json!(target)) || a.len() >= 4)
    {
        return Err("Handoff cycle or handoff limit".into());
    }
    chain.as_array_mut().unwrap().push(json!(target));
    let selection = if p["selection"].is_object() {
        p["selection"].clone()
    } else {
        fallback_selection(p, &read_settings(tx, target)?, &continuation)
    };
    let mut task = json!({"task_id":id,"parent_task_id":p["parent_task_id"],"continued_from_task_id":p["continue_task_id"],"resume_session_id":continuation["session"],"resume_project_id":continuation["project_id"],"chain":chain,"final_owner":final_owner,
            "project":project,"origin":actor,"reviewer":p.get("bound_reviewer").unwrap_or(actor),"executor":{"client":target,"sessionId":null,"project":project},
            "task":required(p,"task")?,"acceptance":p["acceptance"],"title":p["title"],"requirement":p["requirement"],
            "access":p["access"].as_str().unwrap_or("write"),"route":p["route"],"baseline_snapshot":null,"created_at":now(),"wait_mode":p["wait_mode"],"review":p["review"].as_bool().unwrap_or(true),
            "repair_limit":read_settings(tx,agent)?["repair_limit"].as_u64().unwrap_or(0).min(p["repair_rounds"].as_u64().unwrap_or(0)).min(3),
            "round":0,"model_request":selection,"model_status":"REQUESTED"});
    if agent == "synapse" {
        task["local_batch"] = p["message_id"].clone();
        task["local_count"] = p["local_count"].clone();
    }
    if let Some(id) = p["parent_task_id"].as_str() {
        let mut parent = load(tx, id)?;
        if !parent["children"].is_array() {
            parent["children"] = json!([]);
        }
        parent["children"]
            .as_array_mut()
            .unwrap()
            .push(json!(task["task_id"]));
        tx.execute(
            "UPDATE tasks SET body=? WHERE id=?",
            params![parent.to_string(), id],
        )?;
    }
    save(tx, &mut task, "PLANNING")?;
    save(tx, &mut task, "QUEUED")?;
    super::scheduler::claim(tx, root, &mut task)?;
    Ok(task)
}

fn fallback_selection(p: &Value, saved: &Value, continuation: &Value) -> Value {
    let previous = continuation["model"].as_str();
    let model = p["model"]
        .as_str()
        .filter(|model| *model != "default")
        .or(saved["model"].as_str())
        .or(previous);
    let effort = p["effort"]
        .as_str()
        .or(saved["effort"].as_str())
        .or_else(|| {
            (model == previous)
                .then(|| continuation["effort"].as_str())
                .flatten()
        });
    json!({"model":model,"effort":effort})
}

pub(super) fn normalize_params(project: &str, params: &mut Value) -> Result<()> {
    if let Some(path) = params["project_path"].as_str() {
        if canonical_project(path)? != project {
            return Err("Project hint disagrees with the bound project".into());
        }
        params["project_path"] = json!(project);
    }
    if let Some(reviewer) = params.get_mut("bound_reviewer") {
        if canonical_project(required(reviewer, "project")?)? != project {
            return Err("Reviewer project mismatch".into());
        }
        reviewer["project"] = json!(project);
    }
    Ok(())
}
