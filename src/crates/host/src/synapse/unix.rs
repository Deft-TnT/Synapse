pub(crate) fn place_surface(
    window: &tauri::WebviewWindow,
    pos: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> Result<(), String> {
    window
        .set_size(size)
        .and_then(|_| window.set_position(pos))
        .map_err(|e| e.to_string())
}
pub(crate) fn visibility(w: &tauri::WebviewWindow, show: bool) -> tauri::Result<()> {
    if show {
        w.show()
    } else {
        w.hide()
    }
}
pub(crate) async fn finish_drag() -> Result<(), String> {
    Ok(())
}
pub(crate) fn launch(_: &std::path::Path) -> Result<bool, String> {
    Ok(false)
}
pub(crate) fn hide_console(_: &mut std::process::Command) {}

pub(crate) fn may_show_notice_details() -> bool {
    true
}
