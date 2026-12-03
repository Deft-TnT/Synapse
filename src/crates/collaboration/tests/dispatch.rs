use serde_json::{json, Value};
use std::fs;
use synapse_collaboration::{self as core, AGENTS};
use tempfile::TempDir;

struct Fixture {
    data: TempDir,
    project: TempDir,
}
impl Fixture {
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
    fn run(&self, action: &str, agent: &str, p: Value) -> core::Result<Value> {
        core::operate(
            self.data.path(),
            &json!({"agent":agent,"token":format!("{agent:0<64}"),"action":action,
            "actor":{"client":agent,"sessionId":agent,"project":self.project.path(),"binding":"fixture"},"params":p}),
        )
    }
}

#[test]
fn a_delegated_harness_start_is_bound_to_the_saved_task_and_origin() {
    let f = Fixture::new();
    let create = json!({"message_id":"m","target":"deepseek","title":"Example","task":"check the folder","project_path":f.project.path(),"wait_mode":"await"});
    let created = f.run("create", "codex", create.clone()).unwrap();
    let t = &created["task"];
    let auth = json!({"agent":"codex","token":format!("{:0<64}","codex"),"actor":t["origin"],"task_id":t["task_id"],"folder":"not taken from IPC","text":"not taken from IPC"});
    let (start, resume) = core::dispatch::deepseek_start(f.data.path(), &auth).unwrap();
    assert!(resume.is_none());
    assert_eq!(start.request_id, t["task_id"]);
    assert_eq!(start.folder, t["project"]);
    assert!(start.text.contains("check the folder"));
    assert!(start
        .text
        .contains("do not run shell commands to read an external SKILL.md"));
    assert!(!start.text.contains("not taken from IPC"));

    let mut other = auth.clone();
    other["actor"]["sessionId"] = json!("another-session");
    assert!(core::dispatch::deepseek_start(f.data.path(), &other).is_err());
    other = auth.clone();
    other["token"] = json!("wrong");
    assert!(core::dispatch::deepseek_start(f.data.path(), &other).is_err());

    f.run(
        "accepted",
        "codex",
        json!({"task_id":t["task_id"],"session_id":"actual-harness"}),
    )
    .unwrap();
    assert!(core::dispatch::deepseek_start(f.data.path(), &auth).is_err());
    let native = f
        .run(
            "locate",
            "deepseek",
            json!({"task_id":t["task_id"],"session_id":"actual-harness"}),
        )
        .unwrap();
    assert_eq!(native["actor"]["project"], t["project"]);
    let wrong = f
        .run(
            "locate",
            "deepseek",
            json!({"task_id":t["task_id"],"session_id":"another-session"}),
        )
        .unwrap();
    assert!(wrong["actor"].is_null());

    let mut wrong_path = create;
    let outside = tempfile::tempdir().unwrap();
    wrong_path["project_path"] = json!(outside.path());
    assert!(f.run("create", "codex", wrong_path).is_err());
}

#[test]
fn folder_spelling_does_not_change_message_identity() {
    if std::path::MAIN_SEPARATOR != '\\' {
        return;
    }
    let f = Fixture::new();
    let mut p = json!({"message_id":"m","target":"deepseek","task":"inspect","project_path":f.project.path(),"wait_mode":"await"});
    let initial = f.run("create", "codex", p.clone()).unwrap();
    p["project_path"] = json!(format!(
        r"\\?\{}",
        f.project.path().to_string_lossy().to_uppercase()
    ));
    let retry = f.run("create", "codex", p).unwrap();
    assert_eq!(retry["duplicate"], true);
    assert_eq!(initial["task"]["task_id"], retry["task"]["task_id"]);
}
