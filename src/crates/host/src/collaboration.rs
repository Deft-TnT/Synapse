use serde_json::{json, Value};
use std::path::PathBuf;
use synapse_collaboration as core;
use tauri::{Emitter, WebviewWindow};
#[cfg(windows)]
#[path = "collaboration/agy_windows.rs"]
pub(crate) mod agy;
#[cfg(not(windows))]
#[path = "collaboration/agy_unix.rs"]
pub(crate) mod agy;
pub(crate) mod original;
pub(crate) mod workbench;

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
    usage: tauri::State<'_, AgyUsage>,
    agent: String,
    action: String,
    values: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Open the main settings window".into());
    }
    let demo = mode.demo;
    let dir = root(demo)?;
    if action == "agy_path" && agent == "antigravity" {
        if demo {
            return Err("演示模式不访问客户端配置。".into());
        }
        let result = agy::settings(&dir, values.as_ref())?;
        if values.is_some() {
            usage.clear();
            let _ = window.emit("synapse:agy-usage", Value::Null);
        }
        return Ok(result);
    }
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
            read_catalog(&agent, dir.parent().ok_or("数据目录不可用")?, false)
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

mod catalog;
use catalog::{catalog_output, read_catalog, relay_command};
/// One explicit request in the main window. Sharing it with the hover
/// surface never starts a CLI, and results do not outlive this process.
#[derive(Default)]
pub(crate) struct AgyUsage(std::sync::Mutex<(Option<std::time::Instant>, Value)>);

impl AgyUsage {
    fn clear(&self) {
        *self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = (None, Value::Null);
    }
    fn commit(&self, sent: std::time::Instant, next: &Value) -> bool {
        let mut state = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if state.0 != Some(sent) {
            return false;
        }
        state.1 = next.clone();
        true
    }
}
#[tauri::command]
pub(crate) async fn synapse_agy_usage(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
    service: tauri::State<'_, crate::service::Service>,
    cache: tauri::State<'_, AgyUsage>,
    refresh: bool,
) -> Result<Value, String> {
    let allowed = matches!(window.label(), "main" | "strip")
        && !mode.demo
        && service
            .latest_snapshot
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .and_then(|s| s["providers"].as_array())
            .is_some_and(|rows| {
                rows.iter()
                    .any(|r| r["id"] == "antigravity" && r["enabled"] == true)
            });
    if !allowed {
        return if refresh {
            Err("请先开启 Antigravity 后台监控。".into())
        } else {
            Ok(Value::Null)
        };
    }
    let sent = std::time::Instant::now();
    {
        let mut state = cache
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !refresh {
            return Ok(state.1.clone());
        }
        if window.label() != "main" {
            return Err("请在监控面板刷新额度。".into());
        }
        if state.0.is_some_and(|t| t.elapsed().as_secs() < 30) {
            return Err("刚刚已请求刷新，请稍后再试。".into());
        }
        state.0 = Some(sent);
    }
    let data = agent_hud_runtime::local_tools_directory()?;
    let result =
        tauri::async_runtime::spawn_blocking(move || read_catalog("antigravity", &data, true))
            .await
            .map_err(|_| "额度读取中断，请稍后重试。".to_string())
            .and_then(|r| r)
            .and_then(|v| match v["notice"].as_str() {
                Some(msg) => Err(msg.to_owned()),
                None => Ok(v),
            });
    // Do not retain a previous account's buckets after a sign-out. A path
    // change while the CLI is running also invalidates its pending result.
    let next = result.as_ref().unwrap_or(&Value::Null);
    if !cache.commit(sent, next) {
        return Err("CLI 设置已更改，请重新读取。".to_owned());
    }
    let _ = window.emit("synapse:agy-usage", next);
    result
}
