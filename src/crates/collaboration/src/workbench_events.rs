use super::*;
use rusqlite::Connection;

// Only a verified task + native session + project + execution round can
// expose a local report. Looking never sends a wake or acknowledges a read.
pub fn receipt(root: &Path, p: &Value) -> Result<Value> {
    let c = db(root)?;
    let t = load(&c, required(p, "task_id")?)?;
    let folder = project(required(p, "project")?)?;
    let session = required(p, "session_id")?;
    if t["project"] != folder
        || t["executor"]["project"] != folder
        || t["executor"]["client"] != required(p, "client")?
        || t["executor"]["sessionId"] != session
        || t["receipt"]["session_id"] != session
        || p["round"].as_u64().is_none()
        || t["round"] != p["round"]
        || t["state"] == "REVISING"
        || t["queued_revision"] == true
    {
        return Err("项目、会话或执行轮次已变化，请刷新后核对。".into());
    }
    let mut data = json!({"found":t["report"].is_object(),"report":t["report"],"state":t["state"],"audit":t["audit"]});
    privacy::local(root, &mut data);
    Ok(data)
}

fn failure(t: &mut Value, e: &Value) -> &'static str {
    if t["state"] == "DISPATCHED" && e["refused"] == true {
        t["body_sent"] = json!(false);
        t["error"] = json!(e["reason"]
            .as_str()
            .unwrap_or("未通过客户端检查，正文未发送。"));
        return "FAILED";
    }
    t["error"] = json!("尚无法确认执行结果，先核对原对话，请勿重复派发。");
    if t["state"] == "DISPATCHED" {
        return "DELIVERY_UNCERTAIN";
    }
    t["interrupted_state"] = json!("EXECUTING");
    match e["state"].as_str() {
        Some("WAITING_APPROVAL") => {
            t["error"] = json!("客户端要求审批，请在原客户端核对操作。");
            "WAITING_APPROVAL"
        }
        Some("FAILED") => {
            t["error"] = json!("客户端未能完成本轮，请查看原会话。");
            "FAILED"
        }
        Some("PAUSED") => "PAUSED",
        _ => "DELIVERY_UNCERTAIN",
    }
}
pub fn receive(root: &Path, id: &str, event: &Value) -> Result<Value> {
    let mut c = db(root)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut t = load(&tx, id)?;
    if t["origin"]["client"] != "synapse" || t["access"] != "read" || t["review"] != false {
        return Err("工作台不能操作其他任务。".into());
    }
    let mut e = event.clone();
    privacy::local(root, &mut e);
    if t["executor"]["client"] == "deepseek" && e["event"] == "accepted" {
        let id = required(&e["receipt"], "session_id")?;
        let bare = id.strip_prefix("deepseek:").unwrap_or(id);
        if bare.is_empty()
            || bare.len() > 128
            || !bare
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return Err("DSH 会话编号格式无效。".into());
        }
        e["receipt"]["session_id"] = json!(bare);
    }
    let name = required(&e, "event")?;
    let state = required(&t, "state")?.to_owned();
    if !matches!(state.as_str(), "DISPATCHED" | "EXECUTING") {
        return Ok(public_task(t));
    }
    let next = match name {
        "accepted" if state == "DISPATCHED" => {
            let r = &e["receipt"];
            let session = required(r, "session_id")?;
            if t["resume_session_id"]
                .as_str()
                .is_some_and(|s| s != session)
                || (t["executor"]["client"] == "codex" && !r["turn_id"].is_string())
                || (t["executor"]["client"] == "antigravity" && r["cli_cwd"] != t["project"])
            {
                return Err("回执身份不一致。".into());
            }
            t["started_at"] = json!(now());
            t["receipt"] = r.clone();
            t["body_sent"] = json!(true);
            t["executor"]["sessionId"] = json!(session);
            t["model_status"] = json!("SUBMITTED");
            "EXECUTING"
        }
        "result" if state == "EXECUTING" => {
            if t["executor"]["client"] == "deepseek" {
                if t["receipt"]["request_id"] != id
                    || e["task_id"] != id
                    || project(required(&e, "project")?)? != t["project"]
                    || e["session_id"] != t["executor"]["sessionId"]
                    || e["evidence"]["session_id"] != e["session_id"]
                    || e["evidence"]["source"] != "DSH session/event"
                    || e["evidence"]["turn_id"] != e["turn_id"]
                    || required(&e, "turn_id")?.parse::<u64>().is_err()
                {
                    return Err("拒绝未经核实的 DSH 回执。".into());
                }
                t["receipt"]["turn_id"] = e["turn_id"].clone();
            }
            if e["session_id"] != t["executor"]["sessionId"]
                || e["turn_id"] != t["receipt"]["turn_id"]
                || (t["executor"]["client"] == "codex"
                    && e["evidence"]["turn_id"].is_string()
                    && e["evidence"]["turn_id"] != e["turn_id"])
            {
                return Err("拒绝其他原生会话或轮次的答复。".into());
            }
            let work = required(&e, "work")?;
            let project = required(&t, "project")?.to_owned();
            if canonical_project(&project)? != project {
                return Err("项目目录已变化。".into());
            }
            let mut verified = "VERIFIED";
            for k in ["model", "effort"] {
                if t["model_request"][k].is_string() {
                    if !e["evidence"][k].is_string() {
                        verified = "UNVERIFIED";
                    } else if t["model_request"][k] != e["evidence"][k] {
                        verified = "MISMATCH";
                        break;
                    }
                }
            }
            t["answer_truncated"] = json!(e["truncated"] == true);
            result::submit(
                &tx,
                root,
                &project,
                &mut t,
                &json!({"report":{"work":work},"evidence":e["evidence"],"model_status":verified}),
            )?
        }
        "stopped" => failure(&mut t, &e),
        _ => return Err("无效的工作台回执。".into()),
    };
    if t["state"] != next {
        save(&tx, &mut t, next)?;
    }
    tx.commit()?;
    Ok(public_task(t))
}

fn unfinished(c: &Connection) -> Result<Vec<String>> {
    let mut q = c.prepare(
        "SELECT id FROM tasks WHERE json_extract(body,'$.origin.client')='synapse'
        AND json_extract(body,'$.state') IN ('DISPATCHED','EXECUTING')",
    )?;
    let ids = q
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(ids)
}
// Called once, inside the primary instance and before the UI accepts new jobs.
// A native pipe cannot be restored. Never replay a question on restart.
pub fn recover(root: &Path) -> Result<usize> {
    if !root.join("collaboration.sqlite").is_file() {
        return Ok(0);
    }
    let mut c = db(root)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let ids = unfinished(&tx)?;
    for id in &ids {
        let mut t = load(&tx, id)?;
        t["error"] = json!("程序中断，原任务未重发。请先查看原对话和回执。");
        if t["state"] == "EXECUTING" && t["executor"]["client"] == "deepseek" {
            t["interrupted_state"] = json!("EXECUTING");
            save(&tx, &mut t, "PAUSED")?;
        } else {
            save(&tx, &mut t, "DELIVERY_UNCERTAIN")?;
        }
    }
    tx.commit()?;
    Ok(ids.len())
}
