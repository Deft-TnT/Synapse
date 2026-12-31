use synapse_collaboration::reopen::{conversation, Conversation};
use tauri::WebviewWindow;

#[tauri::command]
pub(crate) async fn collaboration_open_original(
    window: WebviewWindow,
    mode: tauri::State<'_, crate::AppState>,
    service: tauri::State<'_, crate::Service>,
    task_id: Option<String>,
    monitored_id: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" || mode.demo {
        return Err("请在本机 Synapse 主窗口打开执行对话".into());
    }
    let dir = super::root(false)?;
    let home = agent_hud_runtime::home_directory()?;
    let snapshot = service
        .latest_snapshot
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let original = match (task_id, monitored_id) {
            (Some(task), None) => conversation(&dir, &home, &task),
            (None, Some(id)) => synapse_collaboration::reopen::monitored_cli(
                snapshot.as_deref().ok_or("请等候本机监控数据")?,
                &home,
                &id,
            ),
            _ => return Err("需要唯一的本地对话记录".into()),
        }
        .map_err(|e| e.to_string())?;
        match original {
            Conversation::Codex(id) => {
                if !agent_hud_runtime::open_codex_thread(&id)? {
                    return Err("无法打开 Codex 原对话，请确认桌面版可用".into());
                }
                Ok(())
            }
            Conversation::Agy { project, session } => {
                super::agy::open_original(&dir, &home, &project, &session)
            }
        }
    })
    .await
    .map_err(|_| "打开执行对话失败".to_owned())?
}
