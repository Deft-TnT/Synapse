use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

pub(super) struct Placement {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    maximized: bool,
}
#[derive(Default)]
pub(crate) struct MainWindow {
    state: Mutex<(u64, Option<Placement>)>,
    introduced: AtomicBool,
}
impl MainWindow {
    pub(crate) fn introduced(&self) -> bool {
        self.introduced.load(Ordering::Acquire)
    }

    pub(crate) fn reopening(&self) {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).0 += 1;
    }

    pub(crate) fn restore(&self, window: &WebviewWindow) {
        let saved = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(p) = &saved.1 {
            let _ = window.set_position(p.position);
            let _ = window.set_size(p.size);
            if p.maximized {
                let _ = window.maximize();
            }
        }
    }
}

pub(crate) fn hide(window: &WebviewWindow) {
    let app = window.app_handle();
    let state = app.state::<MainWindow>();
    let mut saved = state.state.lock().unwrap_or_else(|e| e.into_inner());
    if let (Ok(position), Ok(size), Ok(maximized)) = (
        window.outer_position(),
        window.inner_size(),
        window.is_maximized(),
    ) {
        if !maximized || saved.1.is_none() {
            saved.1 = Some(Placement {
                position,
                size,
                maximized,
            });
        } else if let Some(p) = saved.1.as_mut() {
            p.maximized = true;
        }
    }
    saved.0 += 1;
    let ticket = saved.0;
    drop(saved);
    let _ = window.hide();
    crate::activity::notify(app, "main");
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_secs(12));
        unload(&app, ticket);
    });
}

fn unload(app: &tauri::AppHandle, ticket: u64) {
    let windows = app.state::<crate::auxiliary::AuxiliaryWindows>();
    let _guard = windows.lock.lock().unwrap_or_else(|e| e.into_inner());
    if app
        .state::<MainWindow>()
        .state
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .0
        != ticket
    {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        if matches!(window.is_visible(), Ok(false)) {
            let _ = window.destroy();
        }
    }
}

#[tauri::command]
pub(crate) fn synapse_main_ready(window: WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("主窗口尚未就绪".into());
    }
    window.show().map_err(|e| e.to_string())?;
    crate::activity::notify(window.app_handle(), "main");
    let _ = window.set_focus();
    Ok(!window
        .state::<MainWindow>()
        .introduced
        .swap(true, Ordering::AcqRel))
}

#[tauri::command]
pub(crate) fn synapse_hide_main(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只允许从主窗口收起界面".into());
    }
    hide(&window);
    Ok(())
}
