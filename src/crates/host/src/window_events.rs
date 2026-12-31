//! What the app does as one of its windows is closed, goes away, changes
//! theme, gains focus or resizes.
use tauri::{Manager, Window, WindowEvent};

use crate::{activity, auxiliary, coordinator, hud, inspect, screens, shell, web_sign_in, Service};

pub(crate) fn handle(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if web_sign_in::foreign(window.label()) {
            return;
        }
        if window.label() == "main" {
            api.prevent_close();
            if agent_hud_runtime::product::selected() {
                if let Some(webview) = window.app_handle().get_webview_window("main") {
                    crate::synapse::main_window::hide(&webview);
                }
            } else {
                let _ = window.hide();
            }
            return;
        }
        if auxiliary::closes(window.label()) {
            // Closing Settings or Statistics ends its page and web
            // content process; the next open builds it again.
            activity::forget(window.app_handle(), window.label());
            return;
        }
        api.prevent_close();
        let _ = window.hide();
        activity::notify(window.app_handle(), window.label());
    } else if let WindowEvent::Destroyed = event {
        activity::forget(window.app_handle(), window.label());
        if auxiliary::closes(window.label()) || web_sign_in::foreign(window.label()) {
            shell::windows_changed(window.app_handle());
        }
    } else if let WindowEvent::ThemeChanged(theme) = event {
        coordinator::appearance_changed(window.app_handle(), *theme == tauri::Theme::Light);
    } else if matches!(event, WindowEvent::Focused(_) | WindowEvent::Resized(_)) {
        activity::notify(window.app_handle(), window.label());
    }
}

pub(crate) fn run(app: &tauri::AppHandle, event: tauri::RunEvent) {
    // The app lives in the menu bar: closing its last window does not quit it.
    if let tauri::RunEvent::ExitRequested {
        code: None, api, ..
    } = &event
    {
        api.prevent_exit();
    }
    if matches!(event, tauri::RunEvent::Exit) {
        coordinator::stop(app);
        if !agent_hud_runtime::product::selected() {
            screens::shutdown(app);
            inspect::shutdown(app);
        }
        if let Some(service) = app.try_state::<Service>() {
            service.stop();
        }
        if let Some(windows) = app.try_state::<hud::HudWindows>() {
            windows.stop();
        }
    }
    if shell::reopened(&event) {
        auxiliary::show(app);
    }
}
