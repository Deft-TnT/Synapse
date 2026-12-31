//! A one-shot handoff to an explicitly chosen, already open chat. No
//! background launcher, permission changes, unsolicited push or fallback.
use super::{
    baseline, continuation, scheduler,
    store::{load, now, required, save},
    Result,
};
use rusqlite::Transaction;
use serde_json::{json, Value};
use std::path::Path;

pub(super) const TTL: i64 = 300_000;

pub(super) fn validate(p: &Value, source: &str, previous: &Value) -> Result<()> {
    let visible = p["route"] == "visible";
    if p["continue_task_id"].is_string() && visible != (previous["route"] == "visible") {
        return Err("续接必须沿用原会话的接收方式".into());
    }
    if !visible {
        return Ok(());
    }
    if !matches!(
        (source, p["target"].as_str()),
        ("codex", Some("antigravity")) | ("antigravity", Some("codex"))
    ) || p["delivery"] != "visible"
        || p["access"] != "read"
        || p["review"] != false
        || p["wait_mode"] != "await"
        || p["repair_rounds"].as_u64().unwrap_or_default() != 0
        || p["model"].is_string()
        || p["effort"].is_string()
        || !p["selection"].is_object()
        || p["selection"]["model"].is_string()
        || p["selection"]["effort"].is_string()
        || p["parent_task_id"].is_string()
    {
        return Err(
            "指定对话仅接收双端只读任务，使用当前对话模型，不接受改写、自动修订或模型覆盖".into(),
        );
    }
    Ok(())
}

pub(super) fn accept(tx: Transaction<'_>, root: &Path, actor: &Value, p: &Value) -> Result<Value> {
    let id = required(p, "task_id")?;
    let mut task = load(&tx, id)?;
    let session = required(actor, "sessionId")?;
    if actor["binding"] != "native-visible"
        || session.starts_with("await-")
        || task["route"] != "visible"
        || task["executor"]["client"] != actor["client"]
        || task["project"] != actor["project"]
        || task["access"] != "read"
        || task["state"] != "AWAITING_RECEIVER"
        || !task["executor"]["sessionId"].is_null()
        || task["resume_session_id"]
            .as_str()
            .is_some_and(|sid| sid != session)
        || expired(&task)
    {
        return Err("此任务不可领取，请核对客户端、原对话、项目、有效期与领取状态".into());
    }
    task["resume_session_id"] = json!(session);
    if continuation::busy(&tx, &task)? {
        return Err("此对话还有未结束的协作，请先完成当前任务".into());
    }
    let project = required(actor, "project")?;
    task["baseline_snapshot"] = baseline::capture(Path::new(project), root)?;
    task["executor"]["sessionId"] = json!(session);
    task["receipt"] =
        json!({"route":"visible","session_id":session,"project_scope":"current_chat"});
    task["started_at"] = json!(now());
    task["model_status"] = json!("UNVERIFIED");
    let prompt = scheduler::prompt(&task, false);
    save(&tx, &mut task, "EXECUTING")?;
    tx.commit()?;
    Ok(json!({"task_id":id,"status":"EXECUTING","project_path":project,"prompt":prompt}))
}

pub(super) fn expired(t: &Value) -> bool {
    t["state"] == "AWAITING_RECEIVER"
        && t["route"] == "visible"
        && now() >= t["receiver_until"].as_i64().unwrap_or_default()
}

// If an origin disconnects while the user is choosing a chat, the next
// dashboard read or MCP reconnect must not revive the expired invitation.
pub(super) fn expire_pending(c: &rusqlite::Connection) -> Result<()> {
    let ids = c
        .prepare(
            "SELECT id FROM tasks WHERE json_extract(body,'$.route')='visible' AND
         json_extract(body,'$.state')='AWAITING_RECEIVER' AND json_extract(body,'$.receiver_until')<=?",
        )?
        .query_map([now()], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if ids.is_empty() {
        return Ok(());
    }
    let tx = rusqlite::Transaction::new_unchecked(c, rusqlite::TransactionBehavior::Immediate)?;
    for id in ids {
        let mut task = load(&tx, &id)?;
        if expired(&task) {
            task["error"] = json!("指定对话在 5 分钟内未领取，未启动后台对话。");
            save(&tx, &mut task, "FAILED")?;
        }
    }
    tx.commit()?;
    Ok(())
}
