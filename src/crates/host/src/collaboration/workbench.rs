#[path = "harness.rs"]
mod harness;
use crate::messages::AgentMessages;
use agent_hud_runtime::deepseek_plugin::DeepSeekChannel;
use core::workbench;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::Stdio,
    sync::{Arc, PoisonError},
    time::SystemTime,
};
use synapse_collaboration as core;
use tauri::WebviewWindow;

#[tauri::command]
pub(crate) async fn workbench_action(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
    service: tauri::State<'_, crate::Service>,
    action: String,
    input: Value,
) -> Result<Value, String> {
    if window.label() != "main" || mode.demo || !agent_hud_runtime::product::selected() {
        return Err("请在本机 Synapse 主窗口使用工作台。".into());
    }
    let root = super::root(false)?;
    let published = service
        .latest_snapshot
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    let backend = Arc::clone(&service.backend);
    tauri::async_runtime::spawn_blocking(move || {
        if action == "receipt" {
            return workbench::receipt(&root, &input).map_err(|e| e.to_string());
        }
        let s = published.as_deref().ok_or("正在加载本机客户端。")?;
        let path = input["project"].as_str().ok_or("请先选择一个项目。")?;
        let previous = input["previous"].as_str();
        if action == "check" {
            let target = input["target"].as_str().ok_or("请选择客户端。")?;
            return inspect(&root, s, path, target, previous, true);
        }
        if action != "start" {
            return Err("未知工作台操作。".into());
        }
        let clients = input["clients"]
            .as_array()
            .filter(|cs| matches!(cs.len(), 1 | 2))
            .ok_or("每次只能选择一端或两端。")?;
        let mut harness = None;
        for client in clients {
            let target = client["id"].as_str().ok_or("请选择客户端。")?;
            let checked = inspect(&root, s, path, target, previous, false)?;
            if checked["project"] != input["project"] {
                return Err("项目目录已改变，请重新核对。".into());
            }
            if target == "deepseek" {
                harness = backend
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .messages
                    .clone();
                if harness.is_none() {
                    return Err("DSH 会话投递尚未就绪。".into());
                }
            }
        }
        let batch = workbench::reserve(&root, &input).map_err(|e| e.to_string())?;
        let replayed = batch.jobs.is_empty();
        for job in batch.jobs {
            let root = root.clone();
            let harness = harness.clone();
            tauri::async_runtime::spawn_blocking(move || run(&root, &job, harness));
        }
        Ok(json!({"ids":batch.ids,"duplicate":replayed}))
    })
    .await
    .map_err(|_| "本机工作台暂不可用。".to_string())?
}

fn inspect(
    root: &Path,
    s: &Value,
    path: &str,
    target: &str,
    previous: Option<&str>,
    models: bool,
) -> Result<Value, String> {
    let mut state = workbench::check(root, path, target, previous).map_err(|e| e.to_string())?;
    let data = root.parent().ok_or("数据目录不可用")?;
    if s["settings"]["agentMessages"] != true {
        return Err("请先在设置里启用协作投递服务。".into());
    }
    if !s["providers"].as_array().is_some_and(|list| {
        list.iter()
            .any(|p| p["id"] == target && p["enabled"] == true)
    }) {
        return Err("后台监控未开启，请在设置中启用该客户端。".into());
    }
    let setup = super::change_settings(root, false, target, "check", None)?;
    let installed = &setup["installation"];
    state["configured"] = installed["configured"].clone();
    state["skill"] = installed["skill"].clone();
    state["connection"] = installed["last_connection"].clone();
    state["service"] = json!(true);
    if let Some(session) = state["session"].as_str() {
        if let Some(row) = s["sessions"].as_array().into_iter().flatten().find(|r| {
            r["source"] == target
                && r["id"].as_str().is_some_and(|id| {
                    id == session
                        || id == format!("{target}:{session}")
                        || id == format!("{target}:{session}:main")
                })
        }) {
            if matches!(row["state"].as_str(), Some("running" | "waiting")) {
                return Err("原会话仍在运行或等待审批，请先核实。".into());
            }
            if row["cwd"]
                .as_str()
                .is_some_and(|p| workbench::project(p).ok().as_deref() != state["project"].as_str())
            {
                return Err("原对话项目目录不一致，已停止。".into());
            }
            state["indexed"] = json!(true);
        }
    }
    if target == "deepseek" {
        if s["settings"]["deepseekMessages"] == false {
            return Err("请在设置中开启 DeepSeek Harness 会话投递。".into());
        }
        if installed["configured"] != true {
            return Err("请先在设置中安装或修复 DeepSeek Harness 的 Synapse MCP。".into());
        }
        let channel =
            DeepSeekChannel::new(agent_hud_runtime::deepseek_plugin::channel_directory(data));
        harness::ready(&channel, state["session"].as_str())?;
    }
    if models {
        let mut cmd = super::relay_command(target, data)?;
        cmd.args(["--synapse-catalog", target]);
        if matches!(target, "codex" | "antigravity") {
            cmd.current_dir(state["project"].as_str().ok_or("项目路径不可用")?)
                .arg("--inspect");
            if let Some(session) = state["session"].as_str() {
                cmd.arg(session);
            }
        }
        state["catalog"] = super::catalog_output(target, &mut cmd)?;
    }
    Ok(state)
}
fn run(root: &Path, job: &Value, harness: Option<Arc<AgentMessages>>) {
    let id = job["task_id"].as_str().unwrap_or_default();
    let target = job["executor"]["client"].as_str().unwrap_or_default();
    let received =
        |e: &Value| workbench::receive(root, id, e).map_err(|_| "回执核对失败".to_string());
    if target == "deepseek" {
        if let Some(owner) = harness {
            return harness::ask(root, id, &owner);
        }
    } else if let Ok(mut cmd) = super::relay_command(target, root.parent().unwrap_or(root)) {
        if let Ok(mut child) = cmd
            .arg("--synapse-workbench")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        {
            let mut finished = false;
            if child
                .stdin
                .take()
                .is_some_and(|mut pipe| writeln!(pipe, "{job}").is_ok())
            {
                if let Some(pipe) = child.stdout.take() {
                    for line in BufReader::new(pipe)
                        .lines()
                        .map_while(std::result::Result::ok)
                    {
                        let Ok(e) = serde_json::from_str::<Value>(&line) else {
                            break;
                        };
                        let Ok(t) = received(&e) else { break };
                        if e["event"] != "accepted" {
                            finished = true;
                            if target == "codex"
                                && t["state"] == "COMPLETED"
                                && job["local_count"] == 1
                                && core::auto_open_session(root, None).unwrap_or(false)
                            {
                                if let Some(session) = t["executor"]["sessionId"].as_str() {
                                    let _ = agent_hud_runtime::open_codex_thread(session);
                                }
                            }
                            break;
                        }
                    }
                }
            }
            if !finished {
                let _ = child.kill();
            }
            let _ = child.wait();
            if !finished {
                let _ = received(&json!({"event":"stopped"}));
            }
            return;
        }
    }
    let _ = received(
        &json!({"event":"stopped","refused":true,"reason":"本机客户端启动失败，正文未发送。"}),
    );
}
