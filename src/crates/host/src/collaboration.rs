use serde_json::{json, Value};
use std::path::PathBuf;
use synapse_collaboration as core;
use tauri::WebviewWindow;

pub(crate) fn directory(demo: bool) -> Result<PathBuf, String> {
    let mut r = agent_hud_runtime::local_tools_directory()?;
    if demo {
        r = r.join("demo-run");
    }
    Ok(r.join("collaboration"))
}
fn root(demo: bool) -> Result<PathBuf, String> {
    let r = directory(demo)?;
    agent_hud_runtime::delivery::private_dir(&r).map_err(|e| e.to_string())?;
    Ok(r)
}
#[tauri::command]
pub(crate) async fn collaboration_tasks(
    mode: tauri::State<'_, crate::AppState>,
) -> Result<Vec<Value>, String> {
    let dir = root(mode.demo)?;
    tauri::async_runtime::spawn_blocking(move || core::rows(&dir).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn collaboration_archive_completed(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
) -> Result<usize, String> {
    if window.label() != "main" {
        return Err("请在主窗口清理协作记录".into());
    }
    let dir = root(mode.demo)?;
    tauri::async_runtime::spawn_blocking(move || {
        core::archive_completed(&dir).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn collaboration_events(
    mode: tauri::State<'_, crate::AppState>,
    since: u64,
    cursor: i64,
) -> Result<Vec<Value>, String> {
    core::events(&root(mode.demo)?, since, cursor).map_err(|e| e.to_string())
}
#[tauri::command]
pub(crate) async fn collaboration_auto_open_session(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
    enabled: Option<bool>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("请在主窗口修改协作设置".into());
    }
    let dir = root(mode.demo)?;
    tauri::async_runtime::spawn_blocking(move || {
        core::auto_open_session(&dir, enabled).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn collaboration_settings(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
    service: tauri::State<'_, crate::service::Service>,
    agent: String,
    action: String,
    values: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Open the main settings window".into());
    }
    let demo = mode.demo;
    let dir = root(demo)?;
    if action == "catalog" {
        if demo {
            return Ok(json!({"models":[],"notice":"演示模式不读取本机模型目录"}));
        }
        if agent == "deepseek"
            && !service
                .latest_snapshot
                .read()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .as_ref()
                .is_some_and(|s| s["settings"]["agentMessages"] == true)
        {
            return Ok(
                json!({"models":[],"notice":"请先在 Synapse 设置中开启「协作投递服务」，然后重新查询。"}),
            );
        }
        return tauri::async_runtime::spawn_blocking(move || {
            read_catalog(&agent, dir.parent().ok_or("数据目录不可用")?)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        change_settings(&dir, demo, &agent, &action, values.as_ref())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn change_settings(
    dir: &std::path::Path,
    demo: bool,
    agent: &str,
    action: &str,
    values: Option<&Value>,
) -> Result<Value, String> {
    use agent_hud_runtime::hud_tools::{Client, Places};
    use std::sync::Mutex;
    static EDIT: Mutex<()> = Mutex::new(());
    let _guard = EDIT.lock().map_err(|e| e.to_string())?;
    if demo && action != "check" {
        return Err("演示模式不修改客户端配置".to_string());
    }
    if agent == "claudeCode" {
        return Err("Use the claude adapter ID".into());
    }
    if !core::AGENTS.contains(&agent) {
        return Err("Unknown client".into());
    }
    let client = Client::from_id(if agent == "claude" {
        "claudeCode"
    } else {
        agent
    })
    .ok_or("Unknown client")?;
    let home = agent_hud_runtime::home_directory()?;
    let places = Places::current(&home);
    let config = match client {
        Client::Codex => std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or(home.join(".codex"))
            .join("config.toml"),
        Client::ClaudeCode => std::env::var_os("CLAUDE_CONFIG_DIR")
            .map(PathBuf::from)
            .unwrap_or(home)
            .join(".claude.json"),
        _ => client
            .settings(&places)
            .ok_or("No MCP configuration path")?,
    };
    let paths = core::install::Paths {
        skills: client.skills(&places),
        config,
    };
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    if action == "save" {
        return core::settings(dir, agent, values).map_err(|e| e.to_string());
    }
    let rules_file = match agent {
        "codex" => paths.config.with_file_name("AGENTS.md"),
        "claude" => places.claude.join("CLAUDE.md"),
        "antigravity" => places.home.join(".gemini/GEMINI.md"),
        "deepseek" => places.deepseek.join("AGENTS.md"),
        _ => return Err("Unknown client".into()),
    };
    if matches!(action, "edit" | "write" | "reset") {
        return core::skills::edit(
            dir,
            agent,
            &paths.skills.join("synapse/SKILL.md"),
            action,
            values.unwrap_or(&Value::Null),
        )
        .map_err(|e| e.to_string());
    }
    let index = match action {
        "index" => Some(
            values
                .and_then(|v| v["enabled"].as_bool())
                .ok_or("Missing switch value")?,
        ),
        "uninstall" => Some(false),
        _ => None,
    };
    let enabled = core::skills::rule(dir, agent, &rules_file, index).map_err(|e| e.to_string())?;
    let action = if action == "index" { "check" } else { action };
    let mut state =
        core::install::manage(dir, agent, &paths, &exe, action).map_err(|e| e.to_string())?;
    state["index"] = json!(enabled);
    Ok(
        json!({"installation":state,"defaults":core::settings(dir,agent,None).map_err(|e|e.to_string())?}),
    )
}

fn read_catalog(agent: &str, data: &std::path::Path) -> Result<Value, String> {
    let relay = crate::cli::resource("agent-hud-mcp").ok_or("缺少 MCP 程序")?;
    let engine = crate::cli::resource("agent-hud-engine").ok_or("缺少协作引擎")?;
    let home = agent_hud_runtime::home_directory()?;
    let mut cmd = std::process::Command::new(relay);
    crate::synapse::platform::hide_console(&mut cmd);
    cmd.args(["--synapse-catalog", agent])
        .env("AGENTHUD_ENGINE", engine)
        .env("AGENTHUD_DATA_DIR", data);
    if let Some(path) = crate::client_cli::executable("codex", &home) {
        cmd.env("SYNAPSE_CODEX_BIN", path);
    }
    if let Some(path) = crate::client_cli::executable("claudeCode", &home) {
        cmd.env("SYNAPSE_CLAUDE_BIN", path);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}
