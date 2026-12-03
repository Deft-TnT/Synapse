use super::{geometry::apply_layout, strip_settings, DesktopPrefs};
use serde_json::json;
use std::sync::Mutex;
use tauri::{Manager, WebviewWindow, WebviewWindowBuilder};

#[derive(Default)]
pub(crate) struct SurfaceWindows {
    pub(super) strip: Mutex<()>,
    pub(super) notice: Mutex<()>,
}

// WebView2 allocation runs off the UI thread. The app's window configuration
// remains the single source of geometry, focus policy and navigation URL.
pub(super) fn build(app: &tauri::AppHandle, label: &str) -> Result<WebviewWindow, String> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == label)
        .ok_or("No surface configuration")?;
    WebviewWindowBuilder::from_config(app, config)
        .map_err(|error| error.to_string())?
        .initialization_script(crate::appearance::script(app))
        .build()
        .map_err(|error| error.to_string())
}

pub(super) fn reconcile_strip(app: &tauri::AppHandle) -> Result<(), String> {
    let windows = app.state::<SurfaceWindows>();
    let _guard = windows.strip.lock().map_err(|e| e.to_string())?;
    let prefs = app.state::<DesktopPrefs>();
    let saved = prefs.inner.lock().unwrap_or_else(|e| e.into_inner());
    let (count, anchor, topmost) = strip_settings(&json!(&saved.1));
    drop(saved);
    let existing = app.get_webview_window("strip");
    if count == 0 {
        if let Some(window) = existing {
            window.destroy().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let window = match existing {
        Some(window) => window,
        None => build(app, "strip")?,
    };
    apply_layout(&window, anchor, count, false, true, topmost)?;
    Ok(())
}
