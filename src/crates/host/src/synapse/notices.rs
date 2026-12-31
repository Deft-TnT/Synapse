pub(crate) mod feed;
mod privacy;
use super::{surfaces, DesktopPrefs};
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, WebviewWindow};

const IDLE: Duration = Duration::from_secs(15);

pub(crate) struct Notices {
    boot: i64,
    queue: Mutex<Queue>,
}
#[derive(Default)]
struct Queue {
    items: VecDeque<(String, Value)>,
    seen: HashSet<String>,
    feed: feed::Feed,
    checked: Option<Instant>,
    empty_at: Option<Instant>,
}
impl Queue {
    fn expired(&self, at: Instant) -> bool {
        self.items.is_empty()
            && self
                .empty_at
                .is_some_and(|empty_at| at.saturating_duration_since(empty_at) >= IDLE)
    }
}

impl Default for Notices {
    fn default() -> Self {
        Self {
            boot: chrono::Utc::now().timestamp_millis(),
            queue: Mutex::new(Queue::default()),
        }
    }
}

fn enabled(app: &tauri::AppHandle) -> bool {
    let prefs = app.state::<DesktopPrefs>();
    let saved = prefs.inner.lock().unwrap_or_else(|e| e.into_inner());
    saved.1.get("notify") != Some(&Value::Bool(false))
}

fn quiet_at(hour: u32, outcome: &Value) -> bool {
    !(8..23).contains(&hour)
        && matches!(
            outcome.as_str(),
            Some("COMPLETED" | "RESULT_RECEIVED" | "completed" | "closed")
        )
}
pub(crate) fn observe(app: &tauri::AppHandle, snapshot: &Value, changed: bool) {
    let Some(state) = app.try_state::<Notices>() else {
        return;
    };
    let mut queue = state.queue.lock().unwrap_or_else(|e| e.into_inner());
    let before = queue.items.len();
    let on = enabled(app);
    let quiet = app
        .state::<DesktopPrefs>()
        .inner
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .1
        .get("quietNight")
        == Some(&Value::Bool(true));
    let hour = chrono::Timelike::hour(&chrono::Local::now());
    if changed {
        for (key, row) in completions(snapshot, state.boot) {
            if queue.seen.insert(key.clone()) && on && !(quiet && quiet_at(hour, &row["outcome"])) {
                queue.items.push_back((key, row));
            }
        }
    }
    let check = queue
        .checked
        .is_none_or(|last| last.elapsed() >= Duration::from_secs(1));
    if check {
        queue.checked = Some(Instant::now());
        if let Ok(root) = crate::collaboration::directory(app.state::<crate::AppState>().demo) {
            for row in queue.feed.read(app, &root, state.boot as u64) {
                if on && !(quiet && quiet_at(hour, &row["state"])) {
                    let id = format!("{}-{}", row["task_id"], row["seq"]);
                    queue.items.push_back((
                        id.clone(),
                        json!({
                            "id":id, "source":row["executor"]["client"],
                            "sessionId":row["executor"]["sessionId"],
                            "outcome":row["state"], "title":row["title"],
                            "project":row["project"],
                            "at":iso(row["at"].as_i64()),
                            "startedAt":iso(row["started_at"].as_i64()),
                        }),
                    ));
                }
            }
        }
    }
    let redacted = (check || before != queue.items.len()) && privacy::protect(&mut queue);
    if !queue.items.is_empty()
        && (before == 0 || redacted || app.get_webview_window("notice").is_none())
    {
        queue.empty_at = None;
        drop(queue);
        reconcile_async(app);
    }
}

fn iso(ms: Option<i64>) -> Option<String> {
    chrono::DateTime::from_timestamp_millis(ms?).map(|v| v.to_rfc3339())
}

fn completions(snapshot: &Value, boot: i64) -> Vec<(String, Value)> {
    let mut rows = Vec::new();
    let sessions = snapshot["sessions"].as_array().into_iter().flatten();
    let mut add = |source: &Value,
                   id: &Value,
                   occurred: &Value,
                   turn: &Value,
                   start: &Value,
                   outcome: &Value,
                   session: &Value,
                   title: &Value| {
        if !source
            .as_str()
            .is_some_and(agent_hud_runtime::product::allows)
        {
            return;
        }
        let Some(at) = occurred
            .as_str()
            .and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok())
        else {
            return;
        };
        if at.timestamp_millis() < boot {
            return;
        }
        let key = json!([
            source,
            id,
            turn.as_str().or(start.as_str()).or(occurred.as_str())
        ])
        .to_string();
        rows.push((
            at.timestamp_millis(),
            key.clone(),
            json!({
                "id":key, "source":source, "sessionId":id, "at":occurred,
                "startedAt":start, "outcome":outcome,
                "title":session["title"].as_str().or(title.as_str()),
                "project":session["project"].as_str().or(session["cwd"].as_str()),
            }),
        ));
    };
    for row in snapshot["islandEvents"]["items"]
        .as_array()
        .into_iter()
        .flatten()
    {
        if row["kind"] == "completion" {
            let session = sessions
                .clone()
                .find(|s| s["id"] == row["sessionId"])
                .unwrap_or(&Value::Null);
            add(
                &row["source"],
                &row["sessionId"],
                &row["at"],
                &row["turnId"],
                &row["startedAt"],
                row.get("outcome").unwrap_or(&json!("completed")),
                session,
                &row["title"],
            );
        }
    }
    for row in sessions {
        let live = &row["liveFacts"];
        if live["outcome"].is_string() {
            add(
                &row["source"],
                &row["id"],
                &live["endedAt"],
                &live["turnId"],
                &live["turnStartedAt"],
                &live["outcome"],
                row,
                &row["title"],
            );
        }
    }
    rows.sort_by_key(|(at, _, _)| *at);
    rows.into_iter().map(|(_, id, value)| (id, value)).collect()
}

fn reconcile_async(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let surfaces = app.state::<surfaces::SurfaceWindows>();
        let _guard = surfaces.notice.lock().unwrap_or_else(|e| e.into_inner());
        let state = app.state::<Notices>();
        let queue = state.queue.lock().unwrap_or_else(|e| e.into_inner());
        let has_notice = !queue.items.is_empty();
        let expired = queue.expired(Instant::now());
        drop(queue);
        if has_notice {
            if app.get_webview_window("notice").is_none() {
                if let Err(error) = surfaces::build(&app, "notice") {
                    eprintln!("创建通知窗口失败 {error}");
                }
            }
            let _ = app.emit_to("notice", "synapse:notice", ());
        } else if expired {
            if let Some(window) = app.get_webview_window("notice") {
                let _ = window.destroy();
            }
        }
    });
}

fn idle_timer(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(IDLE);
        reconcile_async(&app);
    });
}

pub(crate) fn dismiss_all(app: &tauri::AppHandle) {
    let state = app.state::<Notices>();
    let mut queue = state.queue.lock().unwrap_or_else(|e| e.into_inner());
    if queue.items.is_empty() {
        return;
    }
    queue.items.clear();
    queue.empty_at = Some(Instant::now());
    drop(queue);
    let _ = app.emit_to("notice", "synapse:notice", ());
    idle_timer(app);
}

#[tauri::command]
pub(crate) fn synapse_notice(
    window: WebviewWindow,
    dismiss: Option<String>,
) -> Result<Value, String> {
    if window.label() != "notice" {
        return Err("通知队列仅供通知窗口使用".into());
    }
    let state = window.state::<Notices>();
    let mut queue = state.queue.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(id) = dismiss {
        if queue.items.front().is_some_and(|(key, _)| *key == id) {
            queue.items.pop_front();
            if queue.items.is_empty() {
                queue.empty_at = Some(Instant::now());
                idle_timer(window.app_handle());
            }
        }
    }
    privacy::protect(&mut queue);
    Ok(queue
        .items
        .front()
        .map(|(_, value)| value.clone())
        .unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_completion_never_hides_attention() {
        for h in 0..24 {
            assert_eq!(quiet_at(h, &json!("COMPLETED")), !(8..23).contains(&h));
            for outcome in ["FAILED", "DELIVERY_UNCERTAIN", "WAITING_APPROVAL"] {
                assert!(!quiet_at(h, &json!(outcome)));
            }
        }
    }
    #[test]
    fn notice_lifetime_starts_after_drain_and_new_arrivals_cancel_expiry() {
        let at = Instant::now();
        let mut queue = Queue {
            empty_at: Some(at),
            ..Queue::default()
        };
        assert!(!queue.expired(at + Duration::from_secs(14)));
        assert!(queue.expired(at + Duration::from_secs(15)));
        queue.items.push_back(("next".into(), json!({})));
        assert!(!queue.expired(at + Duration::from_secs(30)));
        queue.items.clear();
        queue.empty_at = Some(at + Duration::from_secs(30));
        assert!(!queue.expired(at + Duration::from_secs(44)));
        assert!(queue.expired(at + Duration::from_secs(45)));
    }

    #[test]
    fn ordinary_notice_candidates_keep_turn_identity_and_ignore_preboot_records() {
        let time = |seconds| format!("2026-12-01T00:00:{seconds:02}Z");
        let snapshot = json!({
            "sessions":[{"id":"c","source":"codex","cwd":"fixture","title":"active",
            "liveFacts":{"outcome":"completed","turnId":"same","endedAt":time(12)}}],
            "islandEvents":{"items":[
              {"kind":"completion","source":"codex","sessionId":"c","turnId":"same","at":time(12)},
              {"kind":"completion","source":"codex","sessionId":"c","turnId":"earlier","at":time(4)}
            ]}
        });
        let boot = chrono::DateTime::parse_from_rfc3339(&time(8))
            .unwrap()
            .timestamp_millis();
        let records = completions(&snapshot, boot);
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].0, records[1].0);
        assert_eq!(records[1].1["project"], "fixture");
    }
}
