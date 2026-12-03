use tauri::WebviewWindow;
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
