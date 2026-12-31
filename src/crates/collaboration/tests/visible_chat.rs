use serde_json::{json, Value};
use std::fs;
use synapse_collaboration::{self as core, AGENTS};
use tempfile::TempDir;

struct Handoff {
    data: TempDir,
    project: TempDir,
}
impl Handoff {
    fn new() -> Self {
        let f = Self {
            data: tempfile::tempdir().unwrap(),
            project: tempfile::tempdir().unwrap(),
        };
        for a in AGENTS {
            fs::write(f.data.path().join(format!("{a}.key")), format!("{a:0<64}")).unwrap();
        }
        f
    }
    fn run(&self, actor: Value, action: &str, params: Value) -> core::Result<Value> {
        let agent = actor["client"].as_str().unwrap();
        core::operate(
            self.data.path(),
            &json!({"agent":agent,"token":format!("{agent:0<64}"),
            "action":action,"actor":actor,"params":params}),
        )
    }
    fn caller(&self, client: &str, sid: &str) -> Value {
        json!({"client":client,"sessionId":sid,"project":self.project.path(),"binding":"native-visible"})
    }
    fn request(&self, target: &str, key: &str) -> Value {
        json!({"route":"visible","delivery":"visible","task":"Read only","message_id":key,
            "target":target,"project_path":self.project.path(),"review":false,"access":"read",
            "wait_mode":"await","selection":{}})
    }
}

#[test]
fn visible_handoff_can_only_be_claimed_once_in_the_right_chat_and_folder() {
    for (source, target) in [("codex", "antigravity"), ("antigravity", "codex")] {
        let h = Handoff::new();
        let sender = h.caller(source, "sender");
        let receiver = h.caller(target, "desktop");
        let created = h
            .run(sender.clone(), "create", h.request(target, "m"))
            .unwrap();
        assert!(created["task"]["dispatch_prompt"].is_null());
        let handoff = json!({"task_id":created["task"]["task_id"]});
        let mut wrong = receiver.clone();
        wrong["project"] = json!(h.data.path());
        for actor in [sender.clone(), wrong, h.caller(target, "await-fake")] {
            assert!(h.run(actor, "accept_visible", handoff.clone()).is_err());
        }
        let mut fake = handoff.clone();
        fake["session_id"] = json!("hidden-cli");
        assert!(h.run(sender.clone(), "accepted", fake).is_err());
        let opened = h
            .run(receiver.clone(), "accept_visible", handoff.clone())
            .unwrap();
        assert!(opened["prompt"].as_str().unwrap().contains("submit_result"));
        assert!(h
            .run(receiver.clone(), "accept_visible", handoff.clone())
            .is_err());
        let before = h.run(sender.clone(), "status", handoff.clone()).unwrap();
        assert_eq!(before["task"]["executor"]["sessionId"], "desktop");
        assert_eq!(before["task"]["state"], "EXECUTING");
        h.run(receiver.clone(),"result",json!({"task_id":handoff["task_id"],"message_id":"r",
            "report":{"work":"ok","issues":[],"deviations":[],"files":[],"tests":[],"risks":[]},"model_status":"UNVERIFIED"})).unwrap();
        let mut next = h.request(target, "next");
        next["continue_task_id"] = handoff["task_id"].clone();
        let second = h.run(sender, "create", next).unwrap();
        let key = json!({"task_id":second["task"]["task_id"]});
        assert!(h
            .run(h.caller(target, "another"), "accept_visible", key.clone())
            .is_err());
        assert!(h.run(receiver, "accept_visible", key).is_ok());
    }
}

#[test]
fn cancelled_expired_and_non_read_handoffs_never_release_the_prompt() {
    let h = Handoff::new();
    let sender = h.caller("codex", "s");
    let target = h.caller("antigravity", "t");
    for (key, v) in [
        ("access", json!("write")),
        ("target", json!("deepseek")),
        ("review", json!(true)),
        ("effort", json!("low")),
    ] {
        let mut req = h.request("antigravity", "wrong");
        req[key] = v;
        assert!(h.run(sender.clone(), "create", req).is_err());
    }
    for cancel in [true, false] {
        let fresh = h
            .run(
                sender.clone(),
                "create",
                h.request("antigravity", if cancel { "cancel" } else { "expire" }),
            )
            .unwrap();
        let mut key = json!({"task_id":fresh["task"]["task_id"]});
        if cancel {
            key["message_id"] = json!("cancel-id");
            h.run(sender.clone(), "cancel", key.clone()).unwrap();
            key.as_object_mut().unwrap().remove("message_id");
        } else {
            let db =
                rusqlite::Connection::open(h.data.path().join("collaboration.sqlite")).unwrap();
            db.execute(
                "UPDATE tasks SET body=json_set(body,'$.receiver_until',0) WHERE id=?",
                [key["task_id"].as_str().unwrap()],
            )
            .unwrap();
        }
        assert!(h
            .run(target.clone(), "accept_visible", key.clone())
            .is_err());
        if !cancel {
            let rows = core::rows(h.data.path()).unwrap();
            let row = rows
                .iter()
                .find(|r| r["task_id"] == key["task_id"])
                .unwrap();
            assert_eq!(row["state"], "FAILED");
        }
        let final_state = h.run(sender.clone(), "status", key).unwrap();
        assert_eq!(
            final_state["task"]["state"],
            if cancel { "CANCELLED" } else { "FAILED" }
        );
    }
}
