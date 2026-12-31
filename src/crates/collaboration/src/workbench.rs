//! Commands reachable only from the main desktop window. No local actor
//! credential exists in the MCP transport, and no client is impersonated.
use super::{
    continuation, create, dispatch, privacy, result,
    scheduler::{self, canonical_project},
    store::{self, db, load, now, public_task, required, save},
    Result,
};
use rusqlite::TransactionBehavior;
use serde_json::{json, Value};
use std::path::Path;
use uuid::Uuid;
#[path = "workbench_events.rs"]
mod events;
pub use events::{receipt, receive, recover};

pub fn project(path: &str) -> Result<String> {
    let key = canonical_project(path)?;
    if Path::new(&key).parent().is_none() {
        return Err("请选择具体的项目文件夹。".into());
    }
    Ok(key)
}
fn owner(project: &str) -> Value {
    json!({"client":"synapse","project":project,"sessionId":"local-workbench","binding":"desktop"})
}
pub fn check(root: &Path, path: &str, target: &str, previous: Option<&str>) -> Result<Value> {
    let project = project(path)?;
    if !matches!(target, "codex" | "antigravity" | "deepseek") {
        return Err("工作台暂不支持该客户端。".into());
    }
    let session = if let Some(id) = previous {
        let c = db(root)?;
        let old = load(&c, id)?;
        if old["state"] != "COMPLETED"
            || old["receipt"]["session_id"] != old["executor"]["sessionId"]
        {
            return Err("请先核实上一次任务的原生回执。".into());
        }
        let next = continuation::lookup(
            &c,
            &owner(&project),
            &json!({"target":target,"continue_task_id":id}),
        )?;
        let current:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE json_extract(body,'$.continued_from_task_id')=? AND (json_extract(body,'$.state')!='FAILED' OR json_extract(body,'$.executor.sessionId') IS NOT NULL))",[id],|r|r.get(0))?;
        if current {
            return Err("已有新一轮记录，请从最新一轮继续。".into());
        }
        next["session"].clone()
    } else {
        Value::Null
    };
    Ok(json!({"project":project,"session":session}))
}

pub struct Batch {
    pub ids: Vec<String>,
    pub jobs: Vec<Value>,
}

// Make both read-only reservations in one transaction. Replays return
// identifiers and never return launchable jobs, even across restarts.
pub fn reserve(root: &Path, request: &Value) -> Result<Batch> {
    let mut clean = request.clone();
    privacy::local(root, &mut clean);
    if &clean != request {
        return Err("内容可能含有凭据，已阻止发送。".into());
    }
    let mid = required(request, "message_id")?;
    Uuid::parse_str(mid)?;
    let project = project(required(request, "project")?)?;
    let actor = owner(&project);
    let question = required(request, "question")?.trim();
    if question.chars().count() > 4000 {
        return Err("请将直问限制在 4000 字内。".into());
    }
    let clients = request["clients"].as_array().ok_or("请选择执行端。")?;
    let pair = request["dual"] == true;
    if clients.len() != if pair { 2 } else { 1 }
        || (pair && (clients[0]["id"] == clients[1]["id"] || request["previous"].is_string()))
    {
        return Err("双端复核须单独选择两个不同客户端，且使用独立新对话。".into());
    }
    let mut connection = db(root)?;
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut jobs = Vec::new();
    let mut ids = Vec::new();
    for (index, client) in clients.iter().enumerate() {
        let key = format!("synapse-local-{index}");
        let (payload, replayed) = store::replay(&tx, &key, mid, "direct", request)?;
        if let Some(v) = replayed {
            ids.push(required(&v["task"], "task_id")?.to_owned());
            continue;
        }
        let target = required(client, "id")?;
        let previous = request["previous"].as_str();
        check(root, &project, target, previous)?;
        let model = required(client, "model")?;
        let effort = client["effort"].as_str();
        if model.len() > 160
            || !model
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "_./:[]-".contains(c))
            || !(matches!(effort, Some("none" | "minimal" | "low"))
                || (target == "deepseek" && matches!(effort, Some("disabled" | "off"))))
        {
            return Err("请选择该客户端明确支持的轻量模型与推理等级。".into());
        }
        let pending: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM tasks WHERE
          json_extract(body,'$.origin.client')='synapse' AND json_extract(body,'$.project')=?1
          AND json_extract(body,'$.executor.client')=?2 AND json_extract(body,'$.task')=?3
          AND json_extract(body,'$.state') NOT IN ('FAILED','COMPLETED','CANCELLED'))",
            (project.as_str(), target, question),
            |r| r.get(0),
        )?;
        if pending {
            return Err("同项目有相同问题在处理或待核实，请先查原回执。".into());
        }
        let title = question
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(52)
            .collect::<String>();
        let mut t = create::create(
            &tx,
            root,
            &actor,
            &json!({
                "message_id":mid,"local_count":clients.len(),"target":target,"task":question,"title":title,
                "access":"read","review":false,"acceptance":[],"wait_mode":"await",
                "selection":{"model":model,"effort":effort},"continue_task_id":previous,
                "route":if target=="deepseek"{"plugin"}else{"native"}
            }),
        )?;
        if t["state"] != "DISPATCHED" {
            return Err("执行对话正在忙，未发送新问题。".into());
        }
        store::record(&tx, &key, mid, &payload, &t)?;
        ids.push(required(&t, "task_id")?.to_owned());
        t["dispatch_prompt"] = json!(scheduler::prompt(&t, false));
        jobs.push(public_task(t));
    }
    if !jobs.is_empty() && jobs.len() != clients.len() {
        return Err("任务批次不一致，已停止。".into());
    }
    tx.commit()?;
    Ok(Batch { jobs, ids })
}

pub fn harness_start(
    root: &Path,
    id: &str,
) -> Result<(agent_hud_platform::delivery::StartRequest, Option<String>)> {
    let t = load(&db(root)?, id)?;
    if t["origin"]["client"] != "synapse"
        || t["state"] != "DISPATCHED"
        || t["executor"]["client"] != "deepseek"
        || project(required(&t, "project")?)? != t["project"]
    {
        return Err("DSH 任务已变化，未发送。".into());
    }
    dispatch::deepseek_request(&t)
}

/// Stop waiting on a cancelled direct question without touching the client.
pub fn pending(root: &Path, id: &str) -> bool {
    db(root)
        .and_then(|c| load(&c, id))
        .is_ok_and(|t| t["state"] == "EXECUTING" && t["origin"]["client"] == "synapse")
}
