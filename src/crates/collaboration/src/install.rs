use super::{Result, AGENTS};
use serde_json::{json, Value};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;
pub struct Paths {
    pub config: PathBuf,
    pub skills: PathBuf,
}
pub(super) fn read(path: &Path) -> Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
pub(super) fn atomic(path: &Path, body: &str) -> Result<()> {
    let dir = path.parent().ok_or("No parent")?;
    fs::create_dir_all(dir)?;
    let mut f = tempfile::NamedTempFile::new_in(dir)?;
    if let Ok(existing) = fs::metadata(path) {
        f.as_file().set_permissions(existing.permissions())?;
    }
    f.write_all(body.as_bytes())?;
    f.as_file().sync_all()?;
    f.persist(path)?;
    Ok(())
}
pub fn verified(root: &Path, agent: &str, token: &str) -> Result<bool> {
    if !AGENTS.contains(&agent) || token.len() != 64 {
        return Ok(false);
    }
    Ok(read(&root.join(format!("{agent}.key")))?.as_deref() == Some(token))
}
fn config(
    agent: &str,
    old: Option<&str>,
    exe: &Path,
    token: &str,
    remove: bool,
) -> Result<Option<String>> {
    let args = vec![
        "--mcp".to_string(),
        format!(
            "--client={}",
            if agent == "claude" {
                "claudeCode"
            } else {
                agent
            }
        ),
        "--caller".into(),
        agent.to_owned(),
        "--credential".into(),
        token.into(),
    ];
    if agent == "deepseek" {
        return Ok(agent_hud_platform::hud_tools::synapse_patch(
            old,
            (!remove).then_some((exe, &args[..])),
            token,
        )?);
    }
    if agent == "codex" {
        use toml_edit::{value, Array, DocumentMut, Table};
        let mut d = old.unwrap_or("").parse::<DocumentMut>()?;
        if !d.contains_key("mcp_servers") {
            if remove {
                return Ok(old.map(str::to_owned));
            }
            d["mcp_servers"] = toml_edit::Item::Table(Table::new());
        }
        let servers = d["mcp_servers"]
            .as_table_mut()
            .ok_or("Invalid Codex MCP table")?;
        if let Some(current) = servers.get("synapse") {
            if !current
                .get("args")
                .and_then(|v| v.as_array())
                .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(token)))
            {
                return Err("Unowned synapse entry in Codex".into());
            }
        }
        if remove {
            servers.remove("synapse");
        } else {
            let entry = servers
                .entry("synapse")
                .or_insert(toml_edit::Item::Table(Table::new()))
                .as_table_mut()
                .ok_or("Invalid Synapse entry")?;
            entry["command"] = value(exe.to_str().ok_or("Invalid executable path")?);
            entry["args"] = value(args.iter().collect::<Array>());
        }
        return Ok(Some(d.to_string()));
    }
    let text = agent_hud_platform::json_text::config_text(old.unwrap_or(""));
    let previous: Value = serde_json::from_str(text)?;
    let mut d = previous.clone();
    let doc = d.as_object_mut().ok_or("Invalid MCP file")?;
    if remove && !doc.contains_key("mcpServers") {
        return Ok(old.map(str::to_owned));
    }
    let s = doc
        .entry("mcpServers")
        .or_insert(json!({}))
        .as_object_mut()
        .ok_or("Invalid MCP server list")?;
    if let Some(c) = s.get("synapse") {
        if !c["args"]
            .as_array()
            .is_some_and(|a| a.contains(&json!(token)))
        {
            return Err("Unowned synapse entry".into());
        }
    }
    if remove {
        s.remove("synapse");
    } else {
        let e = s.entry("synapse").or_insert(json!({}));
        e["command"] = json!(exe);
        e["args"] = json!(args);
    }
    if previous == d {
        return Ok(old.map(str::to_owned));
    }
    Ok(Some(String::from_utf8(
        agent_hud_platform::json_text::rewrite(Some(text.as_bytes()), &d)?,
    )?))
}
pub fn manage(root: &Path, agent: &str, paths: &Paths, exe: &Path, action: &str) -> Result<Value> {
    if !AGENTS.contains(&agent) {
        return Err("Unknown agent".into());
    }
    let template = super::skills::template(agent)?;
    let owned = root.join(format!("{agent}.skill"));
    let previous = read(&owned)?;
    let key = root.join(format!("{agent}.key"));
    let token = read(&key)?;
    let file = paths.skills.join("synapse").join("SKILL.md");
    let skill = read(&file)?;
    let old = read(&paths.config)?;
    if action == "check" {
        let configured = token.as_ref().is_some_and(|v| {
            old.is_some()
                && config(agent, old.as_deref(), exe, v, false)
                    .is_ok_and(|expected| expected == old)
        });
        return Ok(
            json!({"configured":configured,"skill":skill.is_some() && previous.is_some(),"custom":skill.is_some() && skill!=previous,"last_connection":super::seen(root,agent)?}),
        );
    }
    let remove = action == "uninstall";
    if !remove && !matches!(action, "install" | "update" | "repair") {
        return Err("Unknown install operation".into());
    }
    if remove && token.is_none() {
        return Ok(json!({"changed":false}));
    }
    if skill.is_some() && previous.is_none() {
        return Err("Existing unowned skill preserved".into());
    }
    let custom = skill.is_some() && skill != previous;
    let fresh = token.is_none();
    let token =
        token.unwrap_or_else(|| format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()));
    let new = config(agent, old.as_deref(), exe, &token, remove)?;
    let changed = old != new
        || (!remove && (!custom && skill.as_deref() != Some(template)))
        || (remove && skill.is_some());
    if changed {
        let backup = root
            .join("backups")
            .join(format!("{agent}-{}", Uuid::new_v4()));
        if let Some(data) = &old {
            atomic(&backup.join("config"), data)?;
        }
        if let Some(data) = &skill {
            atomic(&backup.join("SKILL.md"), data)?;
        }
    }
    if read(&paths.config)? != old || read(&file)? != skill {
        return Err("Client configuration changed during installation; retry".into());
    }
    if fresh {
        atomic(&key, &token)?;
    }
    if old != new {
        if let Some(data) = new {
            atomic(&paths.config, &data)?;
        } else if old.is_some() {
            fs::remove_file(&paths.config)?;
        }
    }
    if remove {
        if skill.is_some() && !custom {
            fs::remove_file(&file)?;
        }
        if owned.exists() && !custom {
            fs::remove_file(&owned)?;
        }
        fs::remove_file(key)?;
        super::db(root)?.execute("DELETE FROM connections WHERE agent=?", [agent])?;
    } else if !custom && skill.as_deref() != Some(template) {
        atomic(&file, template)?;
        atomic(&owned, template)?;
    }
    Ok(json!({"changed":changed,"configured":!remove,"skill":!remove,"custom":custom}))
}
