//! Open only an exact native conversation from a durable, local receipt.
//! The WebView supplies a task ID, never a path, executable or arguments.
use super::{
    scheduler::canonical_project,
    store::{db, load, required},
    Result,
};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Debug)]
pub enum Conversation {
    Codex(String),
    Agy { project: PathBuf, session: String },
}

fn uuid(id: &str) -> Result<String> {
    if id.len() != 36 || Uuid::parse_str(id).map(|v| v.to_string()).ok().as_deref() != Some(id) {
        return Err("客户端没有提供有效的原对话标识".into());
    }
    Ok(id.to_owned())
}

fn validate(t: &Value) -> Result<(&str, String)> {
    let session = uuid(required(&t["executor"], "sessionId")?)?;
    let project = required(t, "project")?;
    if t["executor"]["project"] != project
        || t["receipt"]["session_id"] != session
        || canonical_project(project)? != project
    {
        return Err("项目目录或执行会话已改变，未打开其他对话".into());
    }
    Ok((project, session))
}

fn matches_project(home: &Path, session: &str, t: &Value) -> Result<()> {
    let file = home
        .join(".gemini/antigravity-cli/conversations")
        .join(format!("{session}.db"));
    if !file.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err("本机没有找到这条反重力 CLI 对话，请检查账号和对话记录".into());
    }
    // Older Synapse receipts didn't carry a project id. Their immutable
    // session id and cli_cwd still let the user inspect the original chat.
    if let Some(id) = t["receipt"]["project_id"].as_str() {
        let db = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let mut marker = vec![0x92, 1, 36];
        marker.extend_from_slice(uuid(id)?.as_bytes());
        let matched: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM trajectory_metadata_blob WHERE instr(data,?)>0)",
            [marker],
            |r| r.get(0),
        )?;
        if !matched {
            return Err("反重力原会话不再属于该项目".into());
        }
    }
    Ok(())
}

// Called only with a fresh in-process monitor snapshot, not WebView data.
pub fn monitored_cli(snapshot: &Value, home: &Path, index_id: &str) -> Result<Conversation> {
    let row = snapshot["sessions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|s| {
            s["source"] == "antigravity"
                && s["id"] == index_id
                && (s["clientId"] == "antigravity-cli"
                    || matches!(s["client"].as_str(), Some("CLI" | "CLI · exec")))
                && s["parentId"].is_null()
                && s["state"] == "idle"
        })
        .ok_or("未找到空闲的反重力 CLI 对话，请刷新后重试")?;
    let id = index_id
        .strip_prefix("antigravity:")
        .ok_or("原会话编号无效")?;
    let session = uuid(id.strip_suffix(":main").unwrap_or(id))?;
    let project = agent_hud_platform::delivery::local_project(Path::new(required(row, "cwd")?))?;
    matches_project(home, &session, &Value::Null)?;
    Ok(Conversation::Agy { project, session })
}

pub fn conversation(root: &Path, home: &Path, task_id: &str) -> Result<Conversation> {
    let c = db(root)?;
    let t = load(&c, task_id)?;
    let (project, session) = validate(&t)?;
    match (
        t["executor"]["client"].as_str(),
        t["receipt"]["route"].as_str(),
    ) {
        (Some("codex"), Some("app-server")) => Ok(Conversation::Codex(session)),
        (Some("antigravity"), Some("cli")) if t["receipt"]["cli_cwd"] == project => {
            if !matches!(
                t["state"].as_str(),
                Some(
                    "COMPLETED"
                        | "RESULT_RECEIVED"
                        | "REVIEWING"
                        | "REVISION_REQUIRED"
                        | "FAILED"
                        | "PAUSED"
                )
            ) || t["write_reserved"] == true
                || super::continuation::busy(
                    &c,
                    &serde_json::json!({
                        "task_id":task_id,"project":project,"executor": t["executor"],"resume_session_id":session
                    }),
                )?
            {
                return Err("反重力会话仍在使用或投递未确认，请等当前轮次结束后打开".into());
            }
            matches_project(home, &session, &t)?;
            Ok(Conversation::Agy {
                project: agent_hud_platform::delivery::local_project(Path::new(project))?,
                session,
            })
        }
        _ => Err("此任务不支持打开命令行对话".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn opens_only_an_idle_bound_native_chat_in_the_recorded_directory() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("same");
        fs::create_dir(&dir).unwrap();
        let project = canonical_project(dir.to_str().unwrap()).unwrap();
        let root = d.path().join("state");
        let home = d.path();
        let native = home.join(".gemini/antigravity-cli/conversations");
        fs::create_dir_all(&native).unwrap();
        let sid = Uuid::new_v4().to_string();
        let pid = Uuid::new_v4().to_string();
        let c = db(&root).unwrap();
        let mut t = json!({"task_id":"own","project":project,"executor":{"sessionId":sid,"client":"antigravity","project":project},
            "receipt":{"session_id":sid,"cli_cwd":project,"route":"cli","project_id":pid}});
        super::super::store::save(&c, &mut t, "COMPLETED").unwrap();
        assert!(conversation(&root, home, "own").is_err());
        let cli = Connection::open(native.join(format!("{sid}.db"))).unwrap();
        cli.execute("CREATE TABLE trajectory_metadata_blob(data BLOB)", [])
            .unwrap();
        assert!(conversation(&root, home, "own").is_err());
        cli.execute(
            "INSERT INTO trajectory_metadata_blob VALUES(?)",
            [pid.as_bytes()],
        )
        .unwrap();
        assert!(conversation(&root, home, "own").is_err());
        let mut field = vec![0x92, 1, 36];
        field.extend_from_slice(pid.as_bytes());
        cli.execute("INSERT INTO trajectory_metadata_blob VALUES(?)", [field])
            .unwrap();
        assert!(
            matches!(conversation(&root,home,"own").unwrap(),Conversation::Agy{session,..} if session==sid)
        );
        super::super::store::save(&c, &mut t, "EXECUTING").unwrap();
        assert!(conversation(&root, home, "own").is_err());
        t["executor"]["client"] = json!("codex");
        t["receipt"]["route"] = json!("app-server");
        super::super::store::save(&c, &mut t, "COMPLETED").unwrap();
        assert!(
            matches!(conversation(&root,home,"own").unwrap(),Conversation::Codex(id) if id==sid)
        );
        let index = format!("antigravity:{sid}");
        let mut snapshot = json!({"sessions":[{"source":"antigravity","clientId":"antigravity-cli","id":index,"cwd":project,"state":"idle"}]});
        assert!(
            matches!(monitored_cli(&snapshot,home,&index).unwrap(), Conversation::Agy{session,..} if session==sid)
        );
        assert!(monitored_cli(&snapshot, home, &format!("{index}:other")).is_err());
        snapshot["sessions"][0]["state"] = json!("running");
        assert!(monitored_cli(&snapshot, home, &index).is_err());
        snapshot["sessions"][0]["state"] = json!("idle");
        snapshot["sessions"][0]["clientId"] = json!("antigravity");
        assert!(monitored_cli(&snapshot, home, &index).is_err());
        for bad in ["../bad", "a --project", &Uuid::new_v4().to_string()] {
            t["executor"]["sessionId"] = json!(bad);
            super::super::store::save(&c, &mut t, "COMPLETED").unwrap();
            assert!(conversation(&root, home, "own").is_err());
        }
    }
}
