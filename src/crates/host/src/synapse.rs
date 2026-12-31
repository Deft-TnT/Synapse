pub(crate) mod geometry;
pub(crate) mod main_window;
pub(crate) mod notices;
#[cfg(windows)]
#[path = "synapse/windows.rs"]
pub(crate) mod platform;
#[cfg(not(windows))]
#[path = "synapse/unix.rs"]
pub(crate) mod platform;
pub(crate) mod surfaces;
use geometry::Point;
use serde_json::{json, Value};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, WebviewWindow,
};

/// All WebViews subscribe to a revisioned snapshot. Native window focus,
/// WebView2 background throttling and storage-event delivery are independent.
pub(crate) struct DesktopPrefs {
    path: std::path::PathBuf,
    inner: std::sync::Mutex<(u64, serde_json::Map<String, Value>)>,
}
impl DesktopPrefs {
    pub(crate) fn load(demo: bool) -> Result<Self, String> {
        let mut directory = agent_hud_runtime::local_tools_directory()?;
        if demo {
            directory = directory.join("demo-run");
        }
        let path = directory.join("desktop").join("preferences.json");
        let values = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::Map::new(),
            Err(e) => return Err(e.to_string()),
        };
        Ok(Self {
            path,
            inner: std::sync::Mutex::new((0, values)),
        })
    }
}
#[tauri::command]
pub(crate) async fn desktop_preferences(
    app: tauri::AppHandle,
    state: tauri::State<'_, DesktopPrefs>,
    patch: Option<serde_json::Map<String, Value>>,
) -> Result<Value, String> {
    save_preferences(&app, &state, patch)
}

pub(crate) fn observe_notices(app: &tauri::AppHandle, snapshot: &Value, changed: bool) {
    if agent_hud_runtime::product::selected() {
        notices::observe(app, snapshot, changed);
    }
}

pub(crate) fn theme(app: &tauri::AppHandle) -> Option<String> {
    let prefs = app.try_state::<DesktopPrefs>()?;
    let saved = prefs.inner.lock().unwrap_or_else(|e| e.into_inner());
    saved.1.get("theme")?.as_str().map(str::to_owned)
}

fn strip_settings(p: &Value) -> (u32, Option<Point>, bool) {
    let agents = agent_hud_runtime::product::agents();
    let count = if p["bar"] == false {
        0
    } else if let Some(ids) = p["visible"].as_array() {
        agents
            .iter()
            .filter(|agent| ids.iter().any(|v| v == agent.id))
            .count()
    } else {
        agents.len()
    };
    (
        count as u32,
        serde_json::from_value(p["anchor"].clone()).ok(),
        p["topmost"].as_bool().unwrap_or(true),
    )
}

fn save_preferences(
    app: &tauri::AppHandle,
    state: &DesktopPrefs,
    patch: Option<serde_json::Map<String, Value>>,
) -> Result<Value, String> {
    let mut saved = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(patch) = patch {
        if !patch.keys().all(|k| {
            matches!(
                k.as_str(),
                "theme"
                    | "bar"
                    | "topmost"
                    | "visible"
                    | "anchor"
                    | "notify"
                    | "privateNotices"
                    | "quietNight"
                    | "timeout"
                    | "opacity"
            )
        }) {
            return Err("Invalid desktop setting".into());
        }
        let layout_changed = patch
            .keys()
            .any(|key| matches!(key.as_str(), "bar" | "visible" | "topmost" | "anchor"));
        let mut next = saved.1.clone();
        next.extend(patch);
        agent_hud_runtime::delivery::atomic_json(&state.path, &next).map_err(|e| e.to_string())?;
        *saved = (saved.0 + 1, next);
        let payload = json!({"revision":saved.0,"values":saved.1});
        drop(saved);
        if layout_changed {
            surfaces::reconcile_strip(app)?;
        }
        if payload["values"]["notify"] == false {
            notices::dismiss_all(app);
        }
        app.emit("synapse:desktop-preferences", &payload)
            .map_err(|e| e.to_string())?;
        Ok(payload)
    } else {
        Ok(json!({"revision":saved.0,"values":saved.1}))
    }
}

pub(crate) fn restore_strip(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = surfaces::reconcile_strip(&app) {
            eprintln!("恢复悬浮条失败 {error}");
        }
    });
}

pub(crate) fn install_tray(app: &tauri::App) -> tauri::Result<()> {
    let menu = Menu::new(app)?;
    for (id, name) in [
        ("main", "打开 Synapse"),
        ("strip", "显示或隐藏悬浮条"),
        ("theme", "切换主题"),
        ("updates", "检查更新"),
        ("quit", "退出 Synapse"),
    ] {
        menu.append(&MenuItem::with_id(app, id, name, true, None::<&str>)?)?;
    }
    let png: &[u8] = if app
        .primary_monitor()?
        .is_some_and(|monitor| monitor.scale_factor() > 2.)
    {
        include_bytes!("../../../apps/desktop/src-tauri/icons/tray-icon.png")
    } else {
        include_bytes!("../../../apps/desktop/src-tauri/icons/tray-icon-32.png")
    };
    let mut reader = png::Decoder::new(std::io::Cursor::new(png))
        .read_info()
        .expect("bundled tray icon");
    let mut rgba = vec![0; reader.output_buffer_size().expect("tray icon dimensions")];
    let frame = reader.next_frame(&mut rgba).expect("RGBA tray icon");
    TrayIconBuilder::with_id("synapse")
        .icon(tauri::image::Image::new_owned(
            rgba,
            frame.width,
            frame.height,
        ))
        .tooltip("Synapse")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "main" => crate::auxiliary::show(app),
            "strip" | "theme" => {
                let toggle_strip = event.id.as_ref() == "strip";
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || toggle_from_tray(&app, toggle_strip));
            }
            "updates" => crate::auxiliary::show_settings_page(app, "updates".into()),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn toggle_from_tray(app: &tauri::AppHandle, toggle_strip: bool) {
    let prefs = app.state::<DesktopPrefs>();
    let saved = prefs.inner.lock().unwrap_or_else(|e| e.into_inner());
    let values = json!(&saved.1);
    drop(saved);
    let patch = if toggle_strip {
        let on = strip_settings(&values).0 > 0;
        let mut patch = serde_json::Map::from_iter([("bar".into(), json!(!on))]);
        if !on && values["visible"].as_array().is_some_and(Vec::is_empty) {
            let ids: Vec<_> = agent_hud_runtime::product::agents()
                .iter()
                .map(|a| a.id)
                .collect();
            patch.insert("visible".into(), json!(ids));
        }
        patch
    } else {
        let next = match values["theme"].as_str() {
            Some("light") => "dark",
            Some("dark") => "system",
            _ => "light",
        };
        serde_json::Map::from_iter([("theme".into(), json!(next))])
    };
    if let Err(error) = save_preferences(app, &prefs, Some(patch)) {
        eprintln!("保存托盘设置失败 {error}");
    }
}

/// Only the main settings window can save a launcher. Other surfaces can
/// request an agent id, never a command or arguments.
#[tauri::command]
pub(crate) async fn client_launcher(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
    action: String,
    agent: String,
    path: Option<String>,
) -> Result<Value, String> {
    use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
    static WRITES: Mutex<()> = Mutex::new(());
    if !agent_hud_runtime::product::allows(&agent) {
        return Err("未知客户端".into());
    }
    if action != "open" && window.label() != "main" {
        return Err("请在设置中配置启动入口".into());
    }
    let mut directory = agent_hud_runtime::local_tools_directory()?;
    if mode.demo {
        directory = directory.join("demo-run");
    }
    let file = directory.join("desktop").join("client-launchers.json");
    let _guard = WRITES.lock().unwrap_or_else(|e| e.into_inner());
    let mut saved: BTreeMap<String, PathBuf> = match std::fs::read(&file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
        Err(e) => return Err(e.to_string()),
    };
    let valid = |p: &std::path::Path| {
        p.is_absolute()
            && p.is_file()
            && p.extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("exe") || s.eq_ignore_ascii_case("lnk"))
    };
    match action.as_str() {
        "list" => Ok(json!(saved)),
        "set" => {
            if let Some(value) = path.filter(|s| !s.trim().is_empty()) {
                let p = PathBuf::from(value.trim());
                if !valid(&p) {
                    return Err("请选择本机现有的 .exe 或 .lnk 绝对路径".into());
                }
                saved.insert(agent, p);
            } else {
                saved.remove(&agent);
            }
            agent_hud_runtime::delivery::atomic_json(&file, &saved).map_err(|e| e.to_string())?;
            Ok(json!(saved))
        }
        "open" => {
            let Some(p) = saved.get(&agent) else {
                return Ok(json!(false));
            };
            if !valid(p) {
                return Err("配置的启动入口已失效".into());
            }
            if mode.demo {
                return Ok(json!(false));
            }
            platform::launch(p).map(|ok| json!(ok))
        }
        _ => Err("未知启动操作".into()),
    }
}

/// Read the upstream receipt journal without acquiring a collector or changing delivery state.
#[tauri::command]
pub(crate) async fn collaboration_receipts(
    mode: tauri::State<'_, crate::AppState>,
) -> Result<Vec<Value>, String> {
    let mut root = agent_hud_runtime::local_tools_directory()?;
    if mode.demo {
        root = root.join("demo-run");
    }
    let bytes = match std::fs::read(root.join("messaging/messages.json")) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
    };
    let document: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let rows = document["messages"]
        .as_array()
        .ok_or("Invalid receipt journal")?;
    let mut receipts = Vec::new();
    for message in rows.iter().rev() {
        let supported = ["from", "to"].iter().all(|party| {
            message[*party]["client"].as_str().is_some_and(|id| {
                agent_hud_runtime::product::allows(id.split('-').next().unwrap_or(id))
            })
        });
        if supported {
            receipts.push(json!({
                "id":message["id"], "chain":message["chain"], "from":message["from"], "to":message["to"],
                "state":message["state"], "at":message["sentAtMs"], "reason":message["reason"], "pass":message["count"]
            }));
        }
    }
    Ok(receipts)
}
