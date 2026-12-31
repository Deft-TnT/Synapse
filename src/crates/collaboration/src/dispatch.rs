use super::{
    scheduler::{canonical_project, prompt},
    store::{authenticate, db, load, required, same},
    Result, AGENTS,
};
use agent_hud_platform::delivery::{Provider, StartRequest};
use serde_json::{json, Value};
use std::path::Path;

// Internal to the authenticated local relay. Start parameters come from
// the durable reservation, never from the MCP caller's tool arguments.
pub fn deepseek_start(root: &Path, request: &Value) -> Result<(StartRequest, Option<String>)> {
    let agent = authenticate(root, request)?;
    let task = load(&db(root)?, required(request, "task_id")?)?;
    let origin = &task["origin"];
    let project = required(&task, "project")?;
    if origin["client"] != agent
        || !same(origin, &request["actor"])
        || task["executor"]["client"] != "deepseek"
        || !task["executor"]["sessionId"].is_null()
        || task["state"] != "DISPATCHED"
        || canonical_project(project)? != project
    {
        return Err("Synapse has no matching, unstarted DeepSeek dispatch for this project".into());
    }
    deepseek_request(&task)
}
pub(super) fn deepseek_request(task: &Value) -> Result<(StartRequest, Option<String>)> {
    let project = required(task, "project")?;
    Ok((
        StartRequest {
            provider: Provider::DeepSeek,
            request_id: required(task, "task_id")?.to_owned(),
            text: prompt(task, false),
            folder: project.to_owned(),
            title: task["title"].as_str().map(str::to_owned),
            model: task["model_request"]["model"].as_str().map(str::to_owned),
            reasoning_effort: task["model_request"]["effort"].as_str().map(str::to_owned),
        },
        task["resume_session_id"].as_str().map(str::to_owned),
    ))
}

// Only a committed native receipt in the caller's own project can authorize an unindexed open.
pub fn verified_executor_project(root: &Path, request: &Value) -> Result<String> {
    let agent = authenticate(root, request)?;
    let task = load(&db(root)?, required(request, "task_id")?)?;
    let target = required(request, "target")?;
    let requested = required(request, "id")?;
    let project = required(&task, "project")?;
    let actor = &request["actor"];
    if task["state"] == "CANCELLED"
        || task["origin"]["client"] != agent
        || !same(&task["origin"], actor)
        || !AGENTS.contains(&target)
        || task["executor"]["client"] != target
        || task["executor"]["sessionId"] != requested
        || task["executor"]["project"] != project
        || !task["receipt"].is_object()
        || canonical_project(project)? != project
    {
        return Err("任务与发起会话、项目或执行会话不匹配".into());
    }
    Ok(project.to_owned())
}

// The relay supplies the exact native identity from the host, even if the
// task has not made it into the monitor's session index yet.
pub(super) fn locate(c: &rusqlite::Connection, agent: &str, p: &Value) -> Result<Value> {
    let task = load(c, required(p, "task_id")?)?;
    let session = required(p, "session_id")?;
    let actor = ["origin", "reviewer", "executor"]
        .iter()
        .map(|key| &task[*key])
        .find(|candidate| candidate["client"] == agent && candidate["sessionId"] == session);
    let pending = task["state"] == "DISPATCHED"
        && task["executor"]["client"] == agent
        && task["executor"]["sessionId"].is_null();
    Ok(json!({"actor": actor, "awaiting_receipt": pending}))
}
