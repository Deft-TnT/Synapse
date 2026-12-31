use serde_json::{json, Value};
use std::fs;
use synapse_collaboration::operate;

#[test]
fn wake_receipt_can_arrive_before_or_after_the_recipient_and_only_for_its_round() {
    for (read_first, queued) in [(true, true), (true, false), (false, true), (false, false)] {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        for agent in ["claude", "codex"] {
            fs::write(
                data.path().join(format!("{agent}.key")),
                format!("{agent:0<64}"),
            )
            .unwrap();
        }
        let run = |agent: &str, action: &str, params: Value| {
            operate(
                data.path(),
                &json!({"agent":agent,"token":format!("{agent:0<64}"),"action":action,
                    "actor":{"client":agent,"sessionId":agent,"project":project.path()},
                    "params":params}),
            )
        };
        let start = run(
            "claude",
            "create",
            json!({
                "message_id":"ask","task":"question","target":"codex",
                "access":"read","wait_mode":"async","review":false
            }),
        )
        .unwrap();
        let id = &start["task"]["task_id"];
        let get = json!({"task_id":id});
        run(
            "claude",
            "accepted",
            json!({"task_id":id,"session_id":"codex"}),
        )
        .unwrap();
        let report = json!({"task_id":id,"message_id":"reply","report":{"work":"ok"}});
        let result = run("codex", "result", report.clone()).unwrap();
        assert_eq!(result["task"]["wake_status"], "PENDING");
        let receipt = json!({"task_id":id,"round":0,"queued":queued});
        assert!(run("claude", "wake_sent", receipt.clone()).is_err());
        let stale = run(
            "codex",
            "wake_sent",
            json!({"task_id":id,"round":1,"queued":true}),
        )
        .unwrap();
        assert_eq!(stale["task"]["wake_status"], "PENDING");
        if read_first {
            run("claude", "review_begin", get.clone()).unwrap();
        }
        let first = run("codex", "wake_sent", receipt.clone()).unwrap();
        if !read_first {
            assert_eq!(first["task"]["state"], "DELIVERY_UNCERTAIN");
            assert_eq!(
                first["task"]["wake_status"],
                if queued { "QUEUED" } else { "UNCERTAIN" }
            );
            run("claude", "review_begin", get).unwrap();
        } else {
            assert_eq!(first["task"]["state"], "COMPLETED");
        }
        let late = run("codex", "wake_sent", receipt).unwrap();
        assert_eq!(late["task"]["state"], "COMPLETED");
        assert_eq!(late["task"]["wake_status"], "RECEIVED");
        assert_eq!(late["task"]["report"]["work"], "ok");
        assert_eq!(run("codex", "result", report).unwrap()["duplicate"], true);
    }
}
