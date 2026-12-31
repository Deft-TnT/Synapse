use super::{
    store::{load, required, same},
    Result,
};
use rusqlite::Connection;
use serde_json::{json, Value};

pub(super) fn lookup(c: &Connection, actor: &Value, p: &Value) -> Result<Value> {
    let previous = load(c, required(p, "continue_task_id")?)?;
    if !same(&previous["origin"], actor)
        || previous["project"] != actor["project"]
        || previous["executor"]["client"] != p["target"]
    {
        return Err("续接任务必须属于当前发起会话、项目和目标客户端".into());
    }
    let session = previous["executor"]["sessionId"]
        .as_str()
        .filter(|session| !session.is_empty())
        .ok_or("上一轮尚未绑定执行会话")?;
    if previous["write_reserved"] == true
        || !matches!(
            previous["state"].as_str(),
            Some("COMPLETED" | "RESULT_RECEIVED" | "REVIEWING" | "REVISION_REQUIRED" | "FAILED")
        )
    {
        return Err("上一轮执行尚未安全结束，暂不能续接".into());
    }
    let model = previous["evidence"]["model"]
        .as_str()
        .or(previous["receipt"]["accepted_model"].as_str())
        .or(previous["model_request"]["model"].as_str());
    let effort = previous["evidence"]["effort"]
        .as_str()
        .or(previous["model_request"]["effort"].as_str());
    Ok(
        json!({"session":session,"route":previous["receipt"]["route"],"project_id":previous["receipt"]["project_id"],"model":model,"effort":effort}),
    )
}

pub(super) fn busy(c: &Connection, task: &Value) -> Result<bool> {
    let Some(session) = task["resume_session_id"].as_str() else {
        return Ok(false);
    };
    Ok(c.query_row(
        "SELECT EXISTS(SELECT 1 FROM tasks WHERE id!=?1
        AND json_extract(body,'$.project')=?2
        AND json_extract(body,'$.executor.client')=?3
        AND (json_extract(body,'$.resume_session_id')=?4 OR json_extract(body,'$.executor.sessionId')=?4)
        AND (json_extract(body,'$.state') IN ('DISPATCHED','AWAITING_RECEIVER','EXECUTING','REVISING','WAITING_APPROVAL')
        OR (json_extract(body,'$.state') IN ('DELIVERY_UNCERTAIN','PAUSED','CANCELLED')
            AND (json_extract(body,'$.write_reserved')=1
                OR (json_extract(body,'$.report') IS NULL
                    AND json_extract(body,'$.state')!='CANCELLED')))))",
        (
            required(task, "task_id")?,
            required(task, "project")?,
            required(&task["executor"], "client")?,
            session,
        ),
        |row| row.get(0),
    )?)
}
