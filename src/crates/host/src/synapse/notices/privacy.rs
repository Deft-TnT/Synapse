//! A queued item must not regain its title or directory on unlock. Keep
//! session routing and state so the user can still return to the right app.
use super::{Queue, Value};
use crate::synapse::platform;

pub(super) fn protect(queue: &mut Queue) -> bool {
    mask(queue, platform::may_show_notice_details)
}

/// True only if the front item changed and a visible notice must be refreshed.
fn mask(queue: &mut Queue, may_show: impl FnOnce() -> bool) -> bool {
    let Some((_, first)) = queue.items.front() else {
        return false;
    };
    let refresh = first["hideDetails"] != true;
    if !refresh
        && queue
            .items
            .iter()
            .all(|(_, item)| item["hideDetails"] == true)
    {
        return false;
    }
    if may_show() {
        return false;
    }
    for (_, item) in &mut queue.items {
        if let Some(fields) = item.as_object_mut() {
            fields.remove("title");
            fields.remove("project");
            fields.insert("hideDetails".into(), Value::Bool(true));
        }
    }
    refresh
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn fixture() -> (String, Value) {
        (
            "id".into(),
            json!({"sessionId":"target","project":"private folder","title":"private task","outcome":"WAITING_APPROVAL"}),
        )
    }

    #[test]
    fn locking_masks_the_whole_queue_once_and_unlock_never_restores_private_fields() {
        let mut queue = Queue::default();
        assert!(!mask(&mut queue, || panic!("no idle checks")));
        queue.items.push_back(fixture());
        queue.items.push_back(fixture());
        assert!(!mask(&mut queue, || true));
        assert_eq!(queue.items[0].1["title"], "private task");
        assert!(mask(&mut queue, || false));
        assert!(!mask(&mut queue, || panic!("already concealed")));
        queue.items.push_back(fixture());
        assert!(!mask(&mut queue, || false));
        for (_, item) in &queue.items {
            assert_eq!(item["hideDetails"], true);
            assert!(item.get("project").is_none() && item.get("title").is_none());
            assert_eq!(item["sessionId"], "target");
            assert_eq!(item["outcome"], "WAITING_APPROVAL");
        }
        queue.items.push_back(fixture());
        assert!(!mask(&mut queue, || true));
        assert_eq!(queue.items[0].1["hideDetails"], true);
        assert_eq!(queue.items[3].1["title"], "private task");
    }
}
