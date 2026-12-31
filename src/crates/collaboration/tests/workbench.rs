use serde_json::{json, Value};
use std::{fs, path::Path};
use synapse_collaboration::{rows, workbench as w};
use tempfile::TempDir;
use uuid::Uuid;

fn client(id: &str) -> Value {
    json!({"id":id,"model":"model-low","effort":"low"})
}
fn setup() -> (TempDir, TempDir, Value) {
    let dir = tempfile::tempdir().unwrap();
    let root = tempfile::tempdir().unwrap();
    let project = dir.path().join("项目");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("existing.txt"), "existing").unwrap();
    let req = json!({"project":project,"message_id":Uuid::new_v4().to_string(),
        "question":"only answer 1+2","clients":[client("codex")]});
    (dir, root, req)
}
fn accepted(root: &Path, id: &str) -> Value {
    w::receive(root,id,&json!({"event":"accepted","receipt":{"session_id":"thread-a","route":"app-server","turn_id":"turn-a"}})).unwrap()
}
fn answer() -> Value {
    json!({"event":"result","session_id":"thread-a","turn_id":"turn-a","evidence":{"model":"model-low","effort":"low","turn_id":"turn-a","usage":{"input":41,"output":2,"cached":31}},"work":"3"})
}
#[test]
fn a_desktop_question_keeps_native_evidence_and_lookup_never_dispatches_or_acknowledges() {
    let (_dir, root, p) = setup();
    let root = root.path();
    assert!(w::check(root, p["project"].as_str().unwrap(), "codex", None).is_ok());
    assert!(rows(root).unwrap().is_empty());
    let batch = w::reserve(root, &p).unwrap();
    let id = &batch.ids[0];
    assert_eq!(batch.jobs[0]["origin"]["client"], "synapse");
    assert_eq!(batch.jobs[0]["review"], false);
    assert!(batch.jobs[0]["handoff_chars"].as_u64().unwrap() < 40);
    assert!(!batch.jobs[0]["dispatch_prompt"]
        .as_str()
        .unwrap()
        .contains("submit_result"));
    assert!(w::reserve(root, &p).unwrap().jobs.is_empty());
    let mut duplicate = p.clone();
    duplicate["message_id"] = json!(Uuid::new_v4().to_string());
    assert!(w::reserve(root, &duplicate).is_err());
    let original = accepted(root, id);
    let mut other = answer();
    other["turn_id"] = json!("unrelated");
    assert!(w::receive(root, id, &other).is_err());
    let done = w::receive(root, id, &answer()).unwrap();
    assert_eq!(done["state"], "COMPLETED");
    assert_eq!(done["model_status"], "VERIFIED");
    assert_eq!(done["evidence"]["usage"]["input"], 41);
    let notices = synapse_collaboration::events(root, 0, 0).unwrap();
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0]["state"], "COMPLETED");
    let lookup = json!({"task_id":id,"project":p["project"],"client":"codex","session_id":"thread-a","round":0});
    let before = rows(root).unwrap();
    for _ in 0..3 {
        assert_eq!(w::receipt(root, &lookup).unwrap()["report"]["work"], "3");
    }
    for (k, v) in [
        ("session_id", json!("b")),
        ("round", json!(1)),
        ("client", json!("antigravity")),
        ("project", json!(root)),
    ] {
        let mut q = lookup.clone();
        q[k] = v;
        assert!(w::receipt(root, &q).is_err());
    }
    assert_eq!(rows(root).unwrap(), before);
    assert_eq!(before.len(), 1);
    assert!(before[0]["event_seq"].is_number());
    duplicate["continue_task_id"] = json!("ignored");
    duplicate["previous"] = json!(id);
    let second = w::reserve(root, &duplicate).unwrap();
    assert_ne!(batch.ids, second.ids);
    assert_eq!(
        second.jobs[0]["resume_session_id"],
        original["executor"]["sessionId"]
    );
    assert!(w::check(root, p["project"].as_str().unwrap(), "codex", Some(id)).is_err());
}
#[test]
fn no_second_agent_without_confirmation_or_elevated_effort_or_secret_in_direct_prompt() {
    let (_dir, root, mut p) = setup();
    let root = root.path();
    p["clients"] = json!([client("codex"), client("antigravity")]);
    assert!(w::reserve(root, &p).is_err());
    p["dual"] = json!(true);
    p["clients"][1] = client("codex");
    assert!(w::reserve(root, &p).is_err());
    p["clients"][1] = client("antigravity");
    p["clients"][1]["effort"] = json!("high");
    assert!(w::reserve(root, &p).is_err());
    assert!(rows(root).unwrap().is_empty());
    p["clients"][1] = client("antigravity");
    let mut secret = p.clone();
    secret["question"] = json!("token=test_fixture");
    assert!(w::reserve(root, &secret).is_err());
    let pair = w::reserve(root, &p).unwrap();
    assert_eq!(pair.jobs.len(), 2);
    assert_eq!(pair.jobs[0]["local_batch"], pair.jobs[1]["local_batch"]);
    assert_eq!(pair.jobs[0]["project"], pair.jobs[1]["project"]);
    assert_ne!(pair.ids[0], pair.ids[1]);
    assert_eq!(
        pair.jobs[0]["dispatch_prompt"],
        pair.jobs[1]["dispatch_prompt"]
    );
    assert!(w::reserve(root, &p).unwrap().jobs.is_empty());
    p["question"] = json!("different");
    assert!(w::reserve(root, &p).is_err());
}
#[test]
fn restart_retains_uncertainty_and_both_legs_do_not_retry() {
    let (_dir, root, mut p) = setup();
    let root = root.path();
    p["clients"] = json!([client("codex"), client("antigravity")]);
    p["dual"] = json!(true);
    let batch = w::reserve(root, &p).unwrap();
    accepted(root, &batch.ids[0]);
    assert_eq!(w::recover(root).unwrap(), 2);
    assert_eq!(w::recover(root).unwrap(), 0);
    assert!(rows(root)
        .unwrap()
        .iter()
        .all(|t| t["state"] == "DELIVERY_UNCERTAIN"));
    assert!(w::reserve(root, &p).unwrap().jobs.is_empty());
}
#[test]
fn harness_uses_one_native_request_without_a_model_facing_return_contract() {
    let (_dir, root, mut p) = setup();
    let root = root.path();
    p["clients"] = json!([{"id":"deepseek","model":"deepseek/flash","effort":"low"}]);
    let batch = w::reserve(root, &p).unwrap();
    let id = &batch.ids[0];
    let (req, resume) = w::harness_start(root, id).unwrap();
    assert!(resume.is_none());
    assert!(!req.text.contains("submit_result") && !req.text.contains(id));
    assert_eq!(req.reasoning_effort.as_deref(), Some("low"));
    assert_eq!(req.folder, batch.jobs[0]["project"]);
    assert_eq!(req.request_id, *id);
    w::receive(
        root,
        id,
        &json!({"event":"accepted","receipt":{"session_id":"dsh-thread","route":"plugin"}}),
    )
    .unwrap();
    assert!(w::harness_start(root, id).is_err());
    assert!(w::receive(root, id, &answer()).is_err());
    assert_eq!(w::recover(root).unwrap(), 1);
    assert_eq!(rows(root).unwrap()[0]["state"], "PAUSED");
}
#[test]
fn changed_workspaces_or_model_mismatch_cannot_be_marked_passed() {
    for change in [true, false] {
        let (dir, root, p) = setup();
        let root = root.path();
        let batch = w::reserve(root, &p).unwrap();
        let id = &batch.ids[0];
        accepted(root, id);
        let mut e = answer();
        if change {
            fs::write(dir.path().join("项目/new"), "external").unwrap();
        } else {
            e["evidence"]["model"] = json!("alternative")
        }
        let t = w::receive(root, id, &e).unwrap();
        assert_eq!(t["state"], if change { "PAUSED" } else { "FAILED" });
        assert_eq!(
            t["model_status"],
            if change { "VERIFIED" } else { "MISMATCH" }
        );
    }
}

#[test]
fn dsh_prefixed_native_id_joins_mcp_reply_without_allowing_a_nested_call() {
    let (_dir, root, mut p) = setup();
    let root = root.path();
    let stub = "d".repeat(64);
    fs::write(root.join("deepseek.key"), &stub).unwrap();
    p["clients"] = json!([{"id":"deepseek","model":"deepseek/flash","effort":"low"}]);
    let batch = w::reserve(root, &p).unwrap();
    let id = &batch.ids[0];
    let event = |session: &str| json!({"event":"accepted","receipt":{"session_id":session,"route":"plugin"}});
    assert!(w::receive(root, id, &event("deepseek:..")).is_err());
    let accepted = w::receive(root, id, &event("deepseek:session-123")).unwrap();
    assert_eq!(accepted["executor"]["sessionId"], "session-123");
    let act = |session: &str, action: &str, params: Value| {
        synapse_collaboration::operate(
            root,
            &json!({
                "agent":"deepseek","token":stub,"action":action,
                "actor":{"client":"deepseek","sessionId":session,"project":p["project"]},"params":params
            }),
        )
    };
    let nested = json!({"message_id":"nested","target":"codex","task":"do not send","access":"read","review":false});
    let err = act("session-123", "create", nested)
        .unwrap_err()
        .to_string();
    assert!(err.contains("直问仅限"), "{err}");
    let params = json!({"task_id":id,"message_id":"dsh-done","model_status":"VERIFIED",
          "evidence":{"model":"deepseek/flash","effort":"low"},"report":{"work":"3"}});
    assert!(act("other", "result", params.clone()).is_err());
    let done = act("session-123", "result", params.clone()).unwrap();
    assert_eq!(done["task"]["state"], "COMPLETED");
    assert_eq!(
        act("session-123", "result", params).unwrap()["duplicate"],
        true
    );
    assert_eq!(rows(root).unwrap().len(), 1);
    p["previous"] = json!(id);
    p["message_id"] = json!(Uuid::new_v4().to_string());
    let next = w::reserve(root, &p).unwrap();
    assert_eq!(
        w::harness_start(root, &next.ids[0]).unwrap().1.as_deref(),
        Some("session-123")
    );
}

#[test]
fn dsh_native_receipts_require_the_same_request_session_project_and_turn() {
    let (_dir, root, mut p) = setup();
    let root = root.path();
    p["clients"] = json!([{"id":"deepseek","model":"deepseek/flash","effort":"off"}]);
    let batch = w::reserve(root, &p).unwrap();
    let id = &batch.ids[0];
    let req = w::harness_start(root, id).unwrap().0;
    assert!(!req.text.contains("Synapse"));
    assert!(batch.jobs[0]["handoff_chars"].as_u64().unwrap() <= 28);
    w::receive(root,id,&json!({"event":"accepted","receipt":{"route":"plugin","session_id":"deepseek:session-a","request_id":id}})).unwrap();
    assert!(w::pending(root, id));
    let reply = json!({"event":"result","task_id":id,"session_id":"session-a","project":p["project"],"turn_id":"1","work":"3","evidence":{"source":"DSH session/event","turn_id":"1","session_id":"session-a","model":"deepseek/flash","effort":"off","usage":{"input":20,"cached":4,"output":3}}});
    for (field, other) in [
        ("task_id", json!("other")),
        ("session_id", json!("session-b")),
        ("project", json!(root)),
        ("turn_id", json!("0")),
    ] {
        let mut changed = reply.clone();
        changed[field] = other;
        assert!(w::receive(root, id, &changed).is_err());
        assert!(w::pending(root, id));
    }
    let completed = w::receive(root, id, &reply).unwrap();
    assert_eq!(completed["state"], "COMPLETED");
    assert_eq!(completed["model_status"], "VERIFIED");
    assert_eq!(completed["receipt"]["turn_id"], "1");
    assert_eq!(completed["evidence"]["usage"]["input"], 20);
    assert_eq!(completed["report"]["work"], "3");
    assert!(!w::pending(root, id));
    let mut next = reply.clone();
    next["work"] = json!("late");
    assert_eq!(w::receive(root, id, &next).unwrap()["report"]["work"], "3");
    assert!(w::reserve(root, &p).unwrap().jobs.is_empty());
}
