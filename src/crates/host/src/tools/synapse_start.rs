use super::AgentMessages;
use agent_hud_runtime::delivery::Failure;
use serde_json::{json, Value};
use std::path::Path;

pub(super) fn start(
    published: &Value,
    messages: Option<&AgentMessages>,
    data: &Path,
    params: &Value,
) -> Result<Value, String> {
    let refused = |reason: &str| Ok(json!({"delivered":false,"reason":reason}));
    if published["settings"]["agentMessages"] != true {
        return refused("请在 Synapse 设置启用协作投递服务。");
    }
    if published["settings"]["deepseekMessages"] == false {
        return refused("请启用 DeepSeek Harness 的会话投递。");
    }
    let root = data.join("collaboration");
    let (request, resume) = synapse_collaboration::dispatch::deepseek_start(&root, params)
        .map_err(|error| error.to_string())?;
    let providers = published["providers"]
        .as_array()
        .ok_or("客户端状态正在加载")?;
    if !["deepseek", params["agent"].as_str().unwrap_or("")]
        .iter()
        .all(|id| {
            providers
                .iter()
                .any(|p| p["id"] == *id && p["enabled"] == true)
        })
    {
        return refused("发起端或 DeepSeek Harness 未在设置中启用。");
    }
    if let Some(session) = resume.as_deref() {
        let moved = published["sessions"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|row| {
                row["source"] == "deepseek"
                    && row["id"]
                        .as_str()
                        .is_some_and(|id| id.strip_prefix("deepseek:").unwrap_or(id) == session)
                    && row["cwd"]
                        .as_str()
                        .and_then(|folder| {
                            agent_hud_runtime::delivery::project_key(Path::new(folder)).ok()
                        })
                        .is_some_and(|current| current != request.folder)
            });
        if moved {
            return refused("DeepSeek Harness 原执行会话已关联其他项目。");
        }
    }
    let messages = messages.ok_or("协作投递服务正在加载")?;
    Ok(deliver(messages, request, resume.as_deref(), &root))
}
pub(crate) fn deliver(
    messages: &AgentMessages,
    request: agent_hud_runtime::delivery::StartRequest,
    resume: Option<&str>,
    root: &Path,
) -> Value {
    let reply = match messages.start_delegated_deepseek(request, resume) {
        Ok(r) => json!({
            "delivered": match r.state.as_str() { "started" => Some(true), "rejected" => Some(false), _ => None },
            "sessionId":r.session_id,
            "reason":r.reason,
        }),
        Err(e) => {
            let known = matches!(
                e,
                Failure::Rejected(_)
                    | Failure::Unavailable(_)
                    | Failure::Unsupported(_)
                    | Failure::InvalidInput(_)
            );
            json!({"delivered":known.then_some(false),"reason":e.to_string()})
        }
    };
    let mut safe = reply;
    synapse_collaboration::privacy::local(root, &mut safe);
    safe
}
