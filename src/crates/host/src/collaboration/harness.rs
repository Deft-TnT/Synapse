//! A short-lived private ticket binds a DSH plugin response to one desktop
//! question. Task identifiers and model evidence never enter the LLM prompt.
use super::*;
use std::{
    fs,
    io::Write,
    path::PathBuf,
    time::{Duration, Instant, UNIX_EPOCH},
};

const LIFETIME: Duration = Duration::from_secs(12 * 60);
struct Ticket {
    path: PathBuf,
    reply: PathBuf,
    deadline: Instant,
}
impl Drop for Ticket {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_file(&self.reply);
    }
}
impl Ticket {
    fn open(root: &Path, id: &str, folder: &str, previous: Option<&str>) -> Result<Self, String> {
        let data = root.parent().ok_or("数据目录不可用")?;
        let channel =
            DeepSeekChannel::new(agent_hud_runtime::deepseek_plugin::channel_directory(data));
        ready(&channel, previous)?;
        let dir = channel.directory().join("direct");
        agent_hud_runtime::private_directory(&dir)?;
        if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return Err("任务号格式无效".into());
        }
        let path = dir.join(format!("{id}.json"));
        let mut f = fs::File::create_new(&path).map_err(|_| "已有同一任务的直问凭据，未重发。")?;
        let ticket = Self {
            path,
            reply: dir.join(format!("{id}.reply.json")),
            deadline: Instant::now() + LIFETIME,
        };
        if ticket.reply.exists() {
            return Err("已存在此任务的回执。".into());
        }
        let until = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            + LIFETIME;
        writeln!(
            f,
            "{}",
            json!({"id":id,"project":folder,"session":previous,"until":until.as_millis() as u64})
        )
        .map_err(|_| "无法登记直问请求。")?;
        Ok(ticket)
    }
    fn wait(&self, root: &Path, id: &str) -> Option<Value> {
        let mut check = Instant::now() + Duration::from_secs(3);
        while Instant::now() < self.deadline {
            if let Ok(meta) = fs::symlink_metadata(&self.reply) {
                if !meta.is_file() || meta.len() > 512 * 1024 {
                    return None;
                }
                let v: Value = serde_json::from_slice(&fs::read(&self.reply).ok()?).ok()?;
                return (v["task_id"] == id
                    && matches!(v["event"].as_str(), Some("result" | "stopped")))
                .then_some(v);
            }
            if Instant::now() >= check {
                if !workbench::pending(root, id) {
                    return None;
                }
                check = Instant::now() + Duration::from_secs(3);
            }
            std::thread::sleep(Duration::from_millis(350));
        }
        None
    }
}
pub(super) fn ready(channel: &DeepSeekChannel, previous: Option<&str>) -> Result<(), String> {
    let host = channel
        .hosts(SystemTime::now())
        .first()
        .copied()
        .ok_or("未检测到 DeepSeek Harness 会话插件。请安装插件并打开 DSH。")?;
    let version = if let Some(id) = previous {
        let v = channel.channel_version(id);
        if v == 0 {
            return Err("请在 DeepSeek Harness 打开原会话，再检查环境。".into());
        }
        v
    } else {
        host.version
    };
    if version < 5 {
        return Err(
            "请在设置中更新 DSH 会话插件，并使用支持原生回执的 DeepSeek Harness 0.4 或更新版本。"
                .into(),
        );
    }
    Ok(())
}

pub(super) fn ask(root: &Path, id: &str, owner: &AgentMessages) {
    let update = |e: &Value| workbench::receive(root, id, e);
    let Ok((request, resume)) = workbench::harness_start(root, id) else {
        let _ = update(
            &json!({"event":"stopped","refused":true,"reason":"原项目或任务状态已变化，正文未发送。"}),
        );
        return;
    };
    let ticket = match Ticket::open(root, id, &request.folder, resume.as_deref()) {
        Ok(t) => t,
        Err(e) => {
            let _ = update(&json!({"event":"stopped","refused":true,"reason":e}));
            return;
        }
    };
    let r = crate::tools::synapse_start::deliver(owner, request, resume.as_deref(), root);
    if r["delivered"] != true {
        let _ = update(
            &json!({"event":"stopped","refused":r["delivered"]==false,"reason":r["reason"]}),
        );
        return;
    }
    if update(&json!({"event":"accepted","receipt":{
        "route":"plugin","session_id":r["sessionId"],"request_id":id
    }}))
    .is_ok()
    {
        if let Some(answer) = ticket.wait(root, id) {
            if update(&answer).is_ok() {
                return;
            }
        }
    }
    let _ = update(&json!({"event":"stopped"}));
}
