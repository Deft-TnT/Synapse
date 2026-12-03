use super::{
    install::{atomic, read},
    Result,
};
use serde_json::{json, Value};
use std::path::Path;
use uuid::Uuid;

pub fn template(agent: &str) -> Result<&'static str> {
    Ok(match agent {
        "antigravity" => include_str!("../skill/antigravity/SKILL.md"),
        "codex" => include_str!("../skill/codex/SKILL.md"),
        "claude" => include_str!("../skill/claude/SKILL.md"),
        "deepseek" => include_str!("../skill/deepseek/SKILL.md"),
        _ => return Err("Unknown agent".into()),
    })
}
pub fn edit(root: &Path, agent: &str, file: &Path, action: &str, values: &Value) -> Result<Value> {
    let default = template(agent)?;
    let current = read(file)?.ok_or("请先为此客户端安装 Skill")?;
    if !root.join(format!("{agent}.skill")).is_file() {
        return Err("此 Skill 不属于 Synapse".into());
    }
    if action == "edit" {
        return Ok(json!({"text":current,"path":file}));
    }
    if values["original"].as_str() != Some(current.as_str()) {
        return Err("文件已在其他编辑器中修改，请重新打开".into());
    }
    let next = match action {
        "reset" => default,
        "write" => values["text"].as_str().ok_or("需要 Skill 正文")?,
        _ => return Err("Unknown skill action".into()),
    };
    if next.trim().is_empty() || next.len() > 262144 {
        return Err("Skill 为空或超过 256 KiB".into());
    }
    if current != next {
        atomic(
            &root
                .join("backups")
                .join(Uuid::new_v4().to_string())
                .join("SKILL.md"),
            &current,
        )?;
        if read(file)?.as_deref() != Some(current.as_str()) {
            return Err("Skill changed during edit".into());
        }
        atomic(file, next)?;
    }
    if action == "reset" {
        atomic(&root.join(format!("{agent}.skill")), default)?;
    }
    Ok(json!({"text":next,"path":file}))
}
fn block(agent: &str) -> Result<String> {
    template(agent)?;
    Ok(format!("<!-- synapse:{agent}:begin -->\n用户明确要求跨端委派、回传、审计或显式调用 /synapse 时，读取 synapse/SKILL.md。普通单端编码和问答不触发。\n<!-- synapse:{agent}:end -->"))
}
pub fn rule(root: &Path, agent: &str, file: &Path, enabled: Option<bool>) -> Result<bool> {
    let block = block(agent)?;
    let old = read(file)?.unwrap_or_default();
    let sep = if old.contains("\r\n") { "\r\n" } else { "\n" };
    let marker = block.replace('\n', sep);
    let present = old.contains(&marker);
    let ownership = root.join(format!("{agent}.rule"));
    if enabled.is_none() {
        return Ok(present && ownership.exists());
    }
    if present && !ownership.exists() {
        return Err("同名索引不属于本软件".into());
    }
    if enabled == Some(present) {
        return Ok(present);
    }
    if !present
        && (old.contains(&format!("<!-- synapse:{agent}:begin"))
            || old.contains(&format!("<!-- synapse:{agent}:end")))
    {
        return Err("自定义索引标记已修改，请先在规则文件中核对".into());
    }
    let next = if enabled == Some(true) {
        format!("{old}{sep}{marker}{sep}")
    } else {
        old.replacen(&format!("{sep}{marker}{sep}"), "", 1)
    };
    if !old.is_empty() {
        atomic(
            &root
                .join("backups")
                .join(Uuid::new_v4().to_string())
                .join("rules.md"),
            &old,
        )?;
    }
    if read(file)?.unwrap_or_default() != old {
        return Err("Rules changed during edit".into());
    }
    if enabled == Some(true) {
        atomic(
            &ownership,
            if file.exists() { "existing" } else { "created" },
        )?;
    }
    if next.is_empty() && read(&ownership)?.as_deref() == Some("created") {
        std::fs::remove_file(file)?;
    } else {
        atomic(file, &next)?;
    }
    if enabled == Some(false) && ownership.exists() {
        std::fs::remove_file(ownership)?;
    }
    Ok(enabled == Some(true))
}
