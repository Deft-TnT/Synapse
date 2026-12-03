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
