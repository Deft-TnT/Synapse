//! agy runs statusLine.command with cmd /c and pipes its JSON report to stdin.
use super::{InstallContext, FLAG};
use serde_json::{json, Value};
use std::path::Path;

pub(super) fn callback(
    context: &InstallContext,
    data: &Path,
    settings: &Path,
) -> Result<String, String> {
    let quoted = |p: &Path| {
        p.to_str()
            .filter(|s| p.is_absolute() && !s.contains(['"', '%', '!', '\r', '\n']))
            .map(|s| format!("\"{s}\""))
            .ok_or_else(|| {
                "agy 回调路径必须是绝对路径，且可由 Windows 命令解释器原样传递。".to_owned()
            })
    };
    Ok(format!(
        "@{} {FLAG} {} {}",
        quoted(&context.executable)?,
        quoted(data)?,
        quoted(settings)?
    ))
}

pub(super) fn installed_line(original: Option<&Value>, callback: &str) -> Result<Value, String> {
    let mut line = original.cloned().unwrap_or_else(|| json!({}));
    if !line.is_object() || (line["enabled"] != false && line.get("command").is_some()) {
        return Err(
            "已有自定义 agy 状态行。请先在 agy 中保存并移除原命令，再连接 Synapse。".into(),
        );
    }
    line["type"] = json!("command");
    line["enabled"] = json!(true);
    line["stack_with_default"] = json!(true);
    line["command"] = json!(callback);
    Ok(line)
}
