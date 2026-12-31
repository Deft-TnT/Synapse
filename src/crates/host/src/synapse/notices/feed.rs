//! A small counter for the main tab. The existing notice observer owns
//! the only timer and shares one consistent SQLite snapshot with the badge.
use serde_json::{json, Value};
use std::{path::Path, time::SystemTime};
use tauri::{Emitter, WebviewWindow};

#[derive(Default)]
pub(super) struct Feed {
    revision: u64,
    seq: Option<i64>,
    counts: Value,
    legacy: Option<(SystemTime, u64)>,
    cursor: i64,
}

impl Feed {
    fn value(&self) -> Value {
        json!({"revision":self.revision,"counts":self.counts})
    }
    pub(super) fn read(&mut self, app: &tauri::AppHandle, root: &Path, boot: u64) -> Vec<Value> {
        let Ok(batch) = synapse_collaboration::activity(root, boot, self.cursor, self.seq) else {
            return Vec::new();
        };
        let legacy = root
            .parent()
            .and_then(|p| std::fs::metadata(p.join("messaging/messages.json")).ok())
            .and_then(|m| Some((m.modified().ok()?, m.len())));
        let changed = self.seq != Some(batch.latest) || legacy != self.legacy;
        self.cursor = batch.cursor;
        self.legacy = legacy;
        if let Some(counts) = batch.counts {
            self.counts = counts;
        } else if batch.latest == 0 {
            self.counts = Value::Null;
        }
        self.seq = Some(batch.latest);
        if changed {
            self.revision += 1;
            let _ = app.emit("synapse:task-feed", self.value());
        }
        batch.events
    }
}

#[tauri::command]
pub(crate) fn synapse_task_feed(
    window: WebviewWindow,
    state: tauri::State<'_, super::Notices>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("仅主窗口可读取协作概览。".into());
    }
    let q = state.queue.lock().unwrap_or_else(|e| e.into_inner());
    Ok(q.feed.value())
}
