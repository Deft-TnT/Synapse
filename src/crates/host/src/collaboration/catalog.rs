use super::agy;
use serde_json::Value;
pub(super) fn read_catalog(
    agent: &str,
    data: &std::path::Path,
    usage: bool,
) -> Result<Value, String> {
    let mut cmd = relay_command(agent, data)?;
    if usage {
        cmd.arg("--synapse-usage");
    } else {
        cmd.args(["--synapse-catalog", agent]);
    }
    catalog_output(agent, &mut cmd)
}
pub(super) fn relay_command(
    agent: &str,
    data: &std::path::Path,
) -> Result<std::process::Command, String> {
    let relay = crate::cli::resource("agent-hud-mcp").ok_or("缺少 MCP 程序")?;
    let engine = crate::cli::resource("agent-hud-engine").ok_or("缺少协作引擎")?;
    let home = agent_hud_runtime::home_directory()?;
    let mut cmd = std::process::Command::new(relay);
    crate::synapse::platform::hide_console(&mut cmd);
    if agent == "antigravity" {
        agy::configure(&mut cmd, data);
    }
    cmd.env("AGENTHUD_ENGINE", engine)
        .env("AGENTHUD_DATA_DIR", data);
    if let Some(path) = crate::client_cli::executable("codex", &home) {
        cmd.env("SYNAPSE_CODEX_BIN", path);
    }
    if let Some(path) = crate::client_cli::executable("claudeCode", &home) {
        cmd.env("SYNAPSE_CLAUDE_BIN", path);
    }
    cmd.env_remove("SYNAPSE_CREDENTIAL")
        .env_remove("SYNAPSE_CALLER");
    Ok(cmd)
}
pub(super) fn catalog_output(
    agent: &str,
    cmd: &mut std::process::Command,
) -> Result<Value, String> {
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(match agent {
            "codex" => "无法读取 Codex 模型目录，请检查桌面版或 CLI 的安装和登录状态。",
            "antigravity" => "无法读取反重力数据，请检查官方 CLI 版本、登录和网络。",
            _ => "无法读取模型目录，请检查客户端及协作投递服务。",
        }
        .to_owned());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}
