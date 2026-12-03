//! The only update source is compiled into the app. Webviews cannot supply a URL or a key.
use serde_json::{json, Value};
use std::{sync::Mutex, time::Duration};
use tauri::{ipc::Channel, AppHandle, State, WebviewWindow};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(Default)]
pub(crate) struct Pending(Mutex<Option<Update>>);

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    (window.label() == "main")
        .then_some(())
        .ok_or_else(|| "请从 Synapse 主窗口检查更新".into())
}
fn release_page(cfg: &Value) -> Option<String> {
    let endpoint = cfg["endpoints"].get(0)?.as_str()?;
    let repo = endpoint
        .strip_prefix("https://github.com/")?
        .strip_suffix("/releases/latest/download/latest.json")?;
    let parts: Vec<_> = repo.split('/').collect();
    if parts.len() != 2
        || !parts.iter().all(|s| {
            !s.is_empty()
                && *s != "."
                && *s != ".."
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        })
    {
        return None;
    }
    Some(format!("https://github.com/{repo}/releases"))
}
fn config(app: &AppHandle) -> Value {
    app.config()
        .plugins
        .0
        .get("updater")
        .cloned()
        .unwrap_or(Value::Null)
}
fn message(e: Error) -> String {
    match e {
        Error::Minisign(_)
        | Error::SignatureUtf8(_)
        | Error::Base64(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => {
            "更新签名校验失败，已停止安装。请核对正式发布页。".into()
        }
        Error::Reqwest(_) | Error::Network(_) => {
            "无法连接更新源或下载中断，请检查网络后重试。".into()
        }
        Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            "发布页尚无适用于当前平台的更新清单。".into()
        }
        _ => "更新清单或安装包不可用，请重试或前往正式发布页。".into(),
    }
}
#[tauri::command]
pub(crate) async fn synapse_update_check(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Pending>,
) -> Result<Value, String> {
    main_window(&window)?;
    *state.0.lock().map_err(|_| "更新服务繁忙")? = None;
    let cfg = config(&app);
    let Some(page) =
        release_page(&cfg).filter(|_| cfg["pubkey"].as_str().is_some_and(|k| !k.trim().is_empty()))
    else {
        return Ok(json!({"status":"unconfigured"}));
    };
    let update = app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(message)?
        .check()
        .await
        .map_err(message)?;
    let Some(update) = update else {
        return Ok(json!({"status":"current","page":page}));
    };
    if !update
        .download_url
        .as_str()
        .starts_with(&(page.clone() + "/download/"))
    {
        return Err("更新清单中的安装包不属于配置的 GitHub 发布仓库。".into());
    }
    let data =
        json!({"status":"available","version":update.version,"notes":update.body,"page":page});
    *state.0.lock().map_err(|_| "更新服务繁忙")? = Some(update);
    Ok(data)
}
#[tauri::command]
pub(crate) async fn synapse_update_install(
    window: WebviewWindow,
    state: State<'_, Pending>,
    version: String,
    progress: Channel<Value>,
) -> Result<(), String> {
    main_window(&window)?;
    let update = state
        .0
        .lock()
        .map_err(|_| "更新服务繁忙")?
        .take()
        .filter(|u| u.version == version)
        .ok_or("请重新检查更新后安装")?;
    let mut received = 0u64;
    update
        .download_and_install(
            |n, total| {
                received += n as u64;
                let _ = progress.send(json!({"received":received,"total":total}));
            },
            || {},
        )
        .await
        .map_err(message)
}
#[tauri::command]
pub(crate) fn synapse_release_page(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    main_window(&window)?;
    let page = release_page(&config(&app)).ok_or("尚未配置发布仓库")?;
    agent_hud_runtime::open_link_in(&page, &[])?
        .then_some(())
        .ok_or_else(|| "无法打开默认浏览器".into())
}
