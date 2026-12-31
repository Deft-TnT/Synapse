use tauri::WebviewWindow;
// Resizing and then moving separately briefly moves the icon away from
// the pointer on bottom/right edges. Use a single non-activating operation.
pub(crate) fn place_surface(
    window: &WebviewWindow,
    pos: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOZORDER,
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            pos.x,
            pos.y,
            size.width as i32,
            size.height as i32,
            SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER,
        )
    }
    .map_err(|e| e.to_string())
}
pub(crate) fn visibility(window: &WebviewWindow, show: bool) -> tauri::Result<()> {
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};
    unsafe {
        let _ = ShowWindow(
            window.hwnd()?,
            if show { SW_SHOWNOACTIVATE } else { SW_HIDE },
        );
    }
    Ok(())
}
pub(crate) async fn finish_drag() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        while unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } < 0 {
            std::thread::sleep(std::time::Duration::from_millis(35));
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}
pub(crate) fn launch(p: &std::path::Path) -> Result<bool, String> {
    use windows::{
        core::{HSTRING, PCWSTR},
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let path = HSTRING::from(p.as_os_str());
    let result = unsafe {
        ShellExecuteW(
            None,
            windows::core::w!("open"),
            &path,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if result.0 as usize <= 32 {
        return Err("客户端启动失败".into());
    }
    Ok(true)
}
pub(crate) fn hide_console(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000);
}

// agy uses HTTPS_PROXY, while applications launched from Explorer often
// only see the current user's system proxy. Never export credentials or
// forward a proxy to other clients. Respect explicit environment settings.
pub(crate) fn agy_proxy(cmd: &mut std::process::Command) {
    cmd.env_remove("SYNAPSE_AGY_PROXY");
    let Ok(settings) = windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
    else {
        return;
    };
    if settings.get_u32("ProxyEnable") != Ok(1)
        || settings
            .get_string("AutoConfigURL")
            .is_ok_and(|s| !s.is_empty())
    {
        return;
    }
    if let Ok(value) = settings.get_string("ProxyServer") {
        if let Some(url) = loopback_proxy(&value) {
            cmd.env("SYNAPSE_AGY_PROXY", url);
        }
    }
}

fn loopback_proxy(raw: &str) -> Option<String> {
    let address = if raw.contains('=') {
        raw.split(';').find_map(|pair| {
            let (scheme, value) = pair.trim().split_once('=')?;
            scheme.eq_ignore_ascii_case("https").then_some(value)
        })?
    } else {
        raw
    };
    let addr = address
        .trim()
        .strip_prefix("http://")
        .unwrap_or(address.trim());
    let (server, port) = addr.rsplit_once(':')?;
    let port = port.parse::<u16>().ok()?;
    (port != 0 && matches!(server, "localhost" | "127.0.0.1" | "[::1]"))
        .then(|| format!("http://{server}:{port}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn proxy_is_only_the_configured_local_https_endpoint() {
        use super::loopback_proxy;
        assert_eq!(
            loopback_proxy("127.0.0.1:7890").as_deref(),
            Some("http://127.0.0.1:7890")
        );
        assert_eq!(
            loopback_proxy("http=example.test:80;https=localhost:9999").as_deref(),
            Some("http://localhost:9999")
        );
        for raw in [
            "http=localhost:8000",
            "user:pwd@localhost:1234",
            "proxy.test:8000",
            "127.0.0.1:0",
            "localhost:55/path",
            "localhost:65536",
        ] {
            assert!(loopback_proxy(raw).is_none());
        }
    }
}
