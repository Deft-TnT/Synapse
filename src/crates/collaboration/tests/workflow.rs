use serde_json::{json, Value};
use std::{fs, path::Path, process::Command};
use synapse_collaboration::{self as core, baseline, install, AGENTS};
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
    fn task(&self, from: &str, to: &str) -> Value {
        let p = json!({"target":to,"message_id":"one","task":"Implement","acceptance":["tests"],"wait_mode":"await","repair_rounds":3});
        let task = self.run("create", from, p.clone()).unwrap()["task"].clone();
        assert_eq!(self.run("create", from, p).unwrap()["duplicate"], true);
        let id = &task["task_id"];
        assert!(self
            .run("accepted", to, json!({"task_id":id,"session_id":to}))
            .is_err());
        self.run("accepted", from, json!({"task_id":id,"session_id":to}))
            .unwrap();
        task
    }
}
#[test]
fn all_twelve_directed_mock_routes_preserve_role_and_review() {
    let mut n = 0;
    for from in AGENTS {
        for to in AGENTS {
            if from == to {
                continue;
            }
            n += 1;
            let f = Fixture::new();
            let t = f.task(from, to);
            let id = &t["task_id"];
            fs::write(f.project.path().join("done"), "implementation").unwrap();
            let p = json!({"task_id":id,"message_id":"result","report":{"work":"done"},"model_status":"UNVERIFIED"});
            assert!(f.run("result", from, p.clone()).is_err());
            let result = f.run("result", to, p.clone()).unwrap();
            assert_eq!(result["task"]["state"], "RESULT_RECEIVED");
            assert_eq!(result["task"]["scoped_diff"]["files"][0]["path"], "done");
            assert_eq!(f.run("result", to, p).unwrap()["duplicate"], true);
            f.run("review_begin", from, json!({"task_id":id})).unwrap();
            let review = json!({"task_id":id,"message_id":"audit","audit":{"passed":true,"checks":["read diff"]}});
            assert!(f.run("review", to, review.clone()).is_err());
            assert_eq!(
                f.run("review", from, review).unwrap()["task"]["state"],
                "COMPLETED"
            );
            assert_eq!(core::rows(f.data.path()).unwrap().len(), 1);
        }
    }
    assert_eq!(n, 12);
}
#[test]
fn async_queues_keep_reports_until_the_exact_reviewer_and_origin_ack() {
    let f = Fixture::new();
    let reviewer = json!({"client":"deepseek","sessionId":"deepseek","project":f.project.path()});
    let task = f.run("create","claude",json!({"message_id":"wake","task":"change","target":"codex","wait_mode":"async","bound_reviewer":reviewer})).unwrap();
    let id = &task["task"]["task_id"];
    let p = json!({"task_id":id});
    f.run(
        "accepted",
        "claude",
        json!({"task_id":id,"session_id":"codex"}),
    )
    .unwrap();
    let report = json!({"task_id":id,"message_id":"r","report":{"work":"saved"}});
    assert_eq!(
        f.run("result", "codex", report.clone()).unwrap()["task"]["state"],
        "DELIVERY_UNCERTAIN"
    );
    f.run("wake_sent", "codex", p.clone()).unwrap();
    assert_eq!(f.run("result", "codex", report).unwrap()["duplicate"], true);
    assert!(f.run("review_begin", "claude", p.clone()).is_err());
    assert_eq!(
        f.run("review_begin", "deepseek", p.clone()).unwrap()["task"]["report"]["work"],
        "saved"
    );
    let audited = f
        .run(
            "review",
            "deepseek",
            json!({"task_id":id,"audit":{"passed":true}}),
        )
        .unwrap();
    assert_eq!(audited["task"]["state"], "DELIVERY_UNCERTAIN");
    assert_eq!(audited["task"]["final_state"], "COMPLETED");
    assert!(f.run("review_begin", "deepseek", p.clone()).is_err());
    assert!(f.run("ack_final", "deepseek", p.clone()).is_err());
    f.run(
        "final_delivery_uncertain",
        "deepseek",
        json!({"task_id":id,"error":"receiver offline"}),
    )
    .unwrap();
    assert_eq!(
        f.run("ack_final", "claude", p).unwrap()["task"]["state"],
        "COMPLETED"
    );
}
#[test]
fn child_must_finish_before_parent_and_cannot_route_back_to_an_ancestor() {
    let f = Fixture::new();
    let root = f.task("codex", "claude");
    let id = &root["task_id"];
    let child = |target: &str| json!({"parent_task_id":id,"target":target,"task":"nested","message_id":"nested","review":false});
    assert!(f.run("create", "claude", child("codex")).is_err());
    assert_eq!(
        f.run(
            "create",
            "deepseek",
            json!({"target":"antigravity","message_id":"unrelated","task":"other"})
        )
        .unwrap()["task"]["state"],
        "QUEUED"
    );
    let t = f.run("create", "claude", child("antigravity")).unwrap();
    let cid = &t["task"]["task_id"];
    assert_eq!(t["task"]["final_owner"]["client"], "codex");
    let result = json!({"task_id":id,"report":{"work":"parent"}});
    assert!(f.run("result", "claude", result.clone()).is_err());
    f.run(
        "accepted",
        "claude",
        json!({"task_id":cid,"session_id":"antigravity"}),
    )
    .unwrap();
    f.run(
        "result",
        "antigravity",
        json!({"task_id":cid,"report":{"work":"child"}}),
    )
    .unwrap();
    assert!(f.run("result", "claude", result).is_ok());
}
#[test]
fn explicit_model_or_effort_blocks_final_acceptance_without_matching_execution_evidence() {
    for (status, state) in [
        ("UNVERIFIED", "PAUSED"),
        ("MISMATCH", "FAILED"),
        ("VERIFIED", "COMPLETED"),
    ] {
        let f = Fixture::new();
        let t=f.run("create","codex",json!({"target":"claude","task":"test","message_id":"m","review":false,"selection":{"model":"exact","effort":"high"}})).unwrap();
        let id = &t["task"]["task_id"];
        f.run(
            "accepted",
            "codex",
            json!({"task_id":id,"session_id":"claude"}),
        )
        .unwrap();
        let t = f
            .run(
                "result",
                "claude",
                json!({"task_id":id,"model_status":status,"report":{"work":"kept"}}),
            )
            .unwrap();
        assert_eq!(t["task"]["state"], state);
        assert_eq!(t["task"]["report"]["work"], "kept");
        assert!(core::operate(
            f.data.path(),
            &json!({"agent":"claude","token":"invalid","action":"status","params":{"task_id":id}})
        )
        .is_err());
    }
}
fn git(root: &Path, args: &[&str]) -> Vec<u8> {
    let out = Command::new("git")
        .current_dir(root)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout
}
#[test]
fn staged_dirty_and_untracked_content_isolated_from_task_diff() {
    let f = Fixture::new();
    let p = f.project.path();
    git(p, &["init", "-q"]);
    fs::write(p.join("tracked"), "original\n").unwrap();
    git(p, &["add", "."]);
    git(
        p,
        &[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=f@local",
            "commit",
            "-qm",
            "base",
        ],
    );
    fs::write(p.join("tracked"), "staged\n").unwrap();
    git(p, &["add", "."]);
    fs::write(p.join("tracked"), "preexisting dirty\n").unwrap();
    fs::write(p.join("untracked"), [0, 255, 4]).unwrap();
    let index = fs::read(p.join(".git/index")).unwrap();
    let head = git(p, &["rev-parse", "HEAD"]);
    let a = baseline::capture(p, f.data.path()).unwrap();
    assert!(a["untracked"]["untracked"]["sha256"].is_string());
    fs::write(p.join("new.txt"), "task-only\n").unwrap();
    let b = baseline::capture(p, f.data.path()).unwrap();
    let d = baseline::diff(p, &a, &b).unwrap();
    assert_eq!(d["files"], json!(["new.txt"]));
    assert!(!d["patch"].as_str().unwrap().contains("preexisting"));
    assert_eq!(index, fs::read(p.join(".git/index")).unwrap());
    assert_eq!(head, git(p, &["rev-parse", "HEAD"]));
    fs::remove_file(p.join("untracked")).unwrap();
    let c = baseline::capture(p, f.data.path()).unwrap();
    assert_eq!(
        baseline::diff(p, &b, &c).unwrap()["files"],
        json!(["untracked"])
    );
}
#[test]
fn uncertainty_retains_report_repair_requires_authorization_and_audit_detects_drift() {
    let f = Fixture::new();
    let t = f.task("codex", "claude");
    let id = &t["task_id"];
    f.run(
        "result",
        "claude",
        json!({"task_id":id,"report":{"work":"a"}}),
    )
    .unwrap();
    f.run(
        "fault",
        "claude",
        json!({"task_id":id,"state":"DELIVERY_UNCERTAIN","error":"no receipt"}),
    )
    .unwrap();
    let audit = f
        .run("review_begin", "codex", json!({"task_id":id}))
        .unwrap();
    assert_eq!(audit["task"]["report"]["work"], "a");
    f.run(
        "review",
        "codex",
        json!({"task_id":id,"audit":{"passed":false}}),
    )
    .unwrap();
    assert!(f.run("revision", "codex", json!({"task_id":id})).is_err());
    let f = Fixture::new();
    core::settings(f.data.path(), "codex", Some(&json!({"repair_limit":3}))).unwrap();
    let t = f.task("codex", "claude");
    let id = &t["task_id"];
    for n in 0..4 {
        f.run(
            "result",
            "claude",
            json!({"task_id":id,"report":{"work":"a"}}),
        )
        .unwrap();
        f.run("review_begin", "codex", json!({"task_id":id}))
            .unwrap();
        f.run(
            "review",
            "codex",
            json!({"task_id":id,"audit":{"passed":false}}),
        )
        .unwrap();
        assert_eq!(
            f.run(
                "revision",
                "codex",
                json!({"task_id":id,"instructions":"fix"})
            )
            .is_ok(),
            n < 3
        );
    }
    let f = Fixture::new();
    let t = f.task("codex", "claude");
    let id = &t["task_id"];
    f.run(
        "result",
        "claude",
        json!({"task_id":id,"report":{"work":"done"}}),
    )
    .unwrap();
    f.run("review_begin", "codex", json!({"task_id":id}))
        .unwrap();
    fs::write(f.project.path().join("changed-after-report"), "x").unwrap();
    assert_eq!(
        f.run(
            "review",
            "codex",
            json!({"task_id":id,"audit":{"passed":true}})
        )
        .unwrap()["task"]["state"],
        "PAUSED"
    );
}
#[test]
fn config_and_skill_round_trip_for_all_clients_without_touching_neighbours() {
    for agent in AGENTS {
        let data = tempfile::tempdir().unwrap();
        let config = tempfile::tempdir().unwrap();
        let p = install::Paths {
            config: config.path().join("settings"),
            skills: config.path().join("skills"),
        };
        let existing = match agent {
            "codex" => "# keep me\n[mcp_servers.user]\ncommand = 'user'\n",
            "deepseek" => "- insert:\n    - id: user\n      name: user\n",
            _ => "{\"mcpServers\":{\"user\":{\"command\":\"user\"}}}\n",
        };
        fs::write(&p.config, existing).unwrap();
        let edit = |a| {
            install::manage(
                data.path(),
                agent,
                &p,
                Path::new("D:/Program Files/Synapse.exe"),
                a,
            )
            .unwrap()
        };
        edit("install");
        let saved = fs::read(&p.config).unwrap();
        assert_eq!(edit("update")["changed"], false);
        assert_eq!(edit("check")["skill"], true);
        assert_eq!(saved, fs::read(&p.config).unwrap());
        let skill = fs::read_to_string(p.skills.join("synapse/SKILL.md")).unwrap();
        assert!(skill.split("---").nth(1).unwrap().lines().count() < 20);
        edit("uninstall");
        assert_eq!(edit("uninstall")["changed"], false);
        let final_text = fs::read_to_string(&p.config).unwrap();
        assert!(final_text.contains("user"));
        assert!(!final_text.contains("Synapse.exe"));
        assert!(!p.skills.join("synapse/SKILL.md").exists());
        assert!(data.path().join("backups").exists());
    }
}
#[test]
fn queued_writers_acquire_once_against_latest_dirty_tree_and_readers_can_run() {
    let f = Fixture::new();
    let first = f.task("codex", "claude");
    let f_id = &first["task_id"];
    let make = |id: &str, access: &str| {
        f.run("create","deepseek",json!({"target":"antigravity","task":"test","message_id":id,"access":access,"review":false})).unwrap()["task"].clone()
    };
    let second = make("queued", "write");
    let sid = &second["task_id"];
    assert_eq!(second["state"], "QUEUED");
    assert_eq!(make("reader", "read")["state"], "DISPATCHED");
    let claim = || f.run("claim", "deepseek", json!({"task_id":sid})).unwrap()["claimed"] == true;
    assert!(!claim());
    fs::write(f.project.path().join("old"), "first task").unwrap();
    f.run(
        "result",
        "claude",
        json!({"task_id":f_id,"report":{"work":"complete"}}),
    )
    .unwrap();
    let count = std::thread::scope(|scope| {
        let a = scope.spawn(claim);
        let b = scope.spawn(claim);
        a.join().unwrap() as u8 + b.join().unwrap() as u8
    });
    assert_eq!(count, 1);
    f.run(
        "accepted",
        "deepseek",
        json!({"task_id":sid,"session_id":"antigravity"}),
    )
    .unwrap();
    fs::write(f.project.path().join("new"), "second task").unwrap();
    let result = f
        .run(
            "result",
            "antigravity",
            json!({"task_id":sid,"report":{"work":"ok"}}),
        )
        .unwrap();
    assert_eq!(
        result["task"]["scoped_diff"]["files"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(result["task"]["scoped_diff"]["files"][0]["path"], "new");
}
#[test]
fn prompt_reports_and_diff_mask_credentials_and_uncertain_dispatch_does_not_replay() {
    let f = Fixture::new();
    let token = format!("{:0<64}", "claude");
    let p = json!({"target":"claude","message_id":"m","task":format!("inspect {} and api_key=example-value",token),"access":"read"});
    let t = f.run("create", "codex", p.clone()).unwrap()["task"].clone();
    let id = &t["task_id"];
    let prompt = t["dispatch_prompt"].as_str().unwrap();
    assert!(prompt.contains("submit_result"));
    assert!(prompt.contains(id.as_str().unwrap()));
    assert!(!prompt.contains(&token));
    assert!(!prompt.contains("example-value"));
    f.run("fault","codex",json!({"task_id":id,"state":"DELIVERY_UNCERTAIN","error":"Authorization: Bearer example-value"})).unwrap();
    assert_eq!(f.run("create", "codex", p).unwrap()["duplicate"], true);
    assert_eq!(
        f.run("claim", "codex", json!({"task_id":id})).unwrap()["claimed"],
        false
    );
    for state in ["WAITING_APPROVAL", "QUOTA_EXHAUSTED", "CLIENT_OFFLINE"] {
        assert_eq!(
            f.run(
                "fault",
                "codex",
                json!({"task_id":id,"state":state,"error":"reason"})
            )
            .unwrap()["task"]["state"],
            state
        );
    }
}
#[test]
fn independently_edited_skills_survive_updates_and_optional_rules_round_trip() {
    let f = Fixture::new();
    for agent in AGENTS {
        let dir = tempfile::tempdir().unwrap();
        let paths = install::Paths {
            config: dir.path().join("config"),
            skills: dir.path().join("skills"),
        };
        let exe = Path::new("Synapse.exe");
        let rule = dir.path().join("AGENTS.md");
        fs::write(&rule, "user text\r\n").unwrap();
        install::manage(f.data.path(), agent, &paths, exe, "install").unwrap();
        let file = paths.skills.join("synapse/SKILL.md");
        let original = fs::read_to_string(&file).unwrap();
        assert!(original.contains("/synapse") && original.contains("普通单端"));
        let custom = format!("{original}\n我的偏好");
        core::skills::edit(
            f.data.path(),
            agent,
            &file,
            "write",
            &json!({"original":original,"text":custom}),
        )
        .unwrap();
        install::manage(f.data.path(), agent, &paths, exe, "update").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), custom);
        assert!(core::skills::edit(
            f.data.path(),
            agent,
            &file,
            "reset",
            &json!({"original":original})
        )
        .is_err());
        core::skills::edit(
            f.data.path(),
            agent,
            &file,
            "reset",
            &json!({"original":custom}),
        )
        .unwrap();
        assert_eq!(original, fs::read_to_string(&file).unwrap());
        assert_eq!(fs::read_to_string(&rule).unwrap(), "user text\r\n");
        core::skills::rule(f.data.path(), agent, &rule, Some(true)).unwrap();
        core::skills::rule(f.data.path(), agent, &rule, Some(false)).unwrap();
        assert_eq!(fs::read_to_string(&rule).unwrap(), "user text\r\n");
    }
}

#[test]
fn continuation_uses_the_original_session_and_only_the_new_round_diff() {
    let f = Fixture::new();
    let project = f.project.path();
    git(project, &["init", "-q"]);
    let create = |mid| json!({"message_id":mid,"task":"Add a file","target":"codex","review":false,"selection":{"model":"exact","effort":"high"}});
    let first = f.run("create", "antigravity", create("first")).unwrap();
    let first_id = &first["task"]["task_id"];
    let accepted = |id: &Value, session: &str| json!({"task_id":id,"session_id":session});
    f.run("accepted", "antigravity", accepted(first_id, "codex"))
        .unwrap();
    let mut params = create("second");
    params["continue_task_id"] = first_id.clone();
    params["selection"] = Value::Null;
    assert!(f.run("create", "antigravity", params.clone()).is_err());
    fs::write(project.join("first.txt"), "first round\n").unwrap();
    let result = |id: &Value| json!({"task_id":id,"report":{"work":"wrote file"},"evidence":{"model":"exact","effort":"high"},"model_status":"VERIFIED"});
    assert_eq!(
        f.run("result", "codex", result(first_id)).unwrap()["task"]["state"],
        "COMPLETED"
    );
    assert_eq!(core::archive_completed(f.data.path()).unwrap(), 1);
    assert!(core::rows(f.data.path()).unwrap().is_empty());
    assert!(f.run("create", "claude", params.clone()).is_err());
    let mut wrong_target = params.clone();
    wrong_target["target"] = json!("claude");
    assert!(f.run("create", "antigravity", wrong_target).is_err());
    let other = tempfile::tempdir().unwrap();
    assert!(core::operate(
        f.data.path(),
        &json!({
           "agent":"antigravity","token":format!("{:0<64}", "antigravity"),"action":"create",
           "actor":{"client":"antigravity","sessionId":"antigravity","project":other.path()},
           "params":params,
        })
    )
    .is_err());

    let second = f.run("create", "antigravity", params.clone()).unwrap();
    let id = &second["task"]["task_id"];
    assert_ne!(id, first_id);
    assert_eq!(second["task"]["continued_from_task_id"], *first_id);
    assert_eq!(second["task"]["resume_session_id"], "codex");
    assert_eq!(
        second["task"]["model_request"],
        json!({"model":"exact","effort":"high"})
    );
    assert_eq!(
        f.run("create", "antigravity", params).unwrap()["duplicate"],
        true
    );
    assert!(f
        .run("accepted", "antigravity", accepted(id, "wrong-session"))
        .is_err());
    f.run("accepted", "antigravity", accepted(id, "codex"))
        .unwrap();
    fs::write(project.join("second.txt"), "second round\n").unwrap();
    let done = f.run("result", "codex", result(id)).unwrap();
    assert_eq!(done["task"]["scoped_diff"]["files"], json!(["second.txt"]));
    let patch = done["task"]["scoped_diff"]["patch"].as_str().unwrap();
    assert!(patch.contains("+second round") && !patch.contains("first round"));
}

#[test]
fn resume_selection_preserves_validated_values_and_uses_current_defaults_when_missing() {
    let f = Fixture::new();
    let first = f
        .run(
            "create",
            "antigravity",
            json!({"message_id":"old","task":"check","target":"codex","review":false}),
        )
        .unwrap();
    let id = &first["task"]["task_id"];
    f.run(
        "accepted",
        "antigravity",
        json!({"task_id":id,"session_id":"codex"}),
    )
    .unwrap();
    f.run(
        "result",
        "codex",
        json!({"task_id":id,"report":{"work":"done"},"evidence":{"model":"old","effort":"high"}}),
    )
    .unwrap();
    let create = |message| json!({"message_id":message,"task":"check","target":"codex","review":false,"access":"read","continue_task_id":id});
    core::settings(
        f.data.path(),
        "codex",
        Some(&json!({"model":"new","effort":"low"})),
    )
    .unwrap();
    let with_default = f
        .run("create", "antigravity", create("new-default"))
        .unwrap();
    assert_eq!(
        with_default["task"]["model_request"],
        json!({"model":"new","effort":"low"})
    );
    let mut explicit = create("explicit");
    explicit["model"] = json!("explicit");
    explicit["effort"] = json!("medium");
    assert_eq!(
        f.run("create", "antigravity", explicit).unwrap()["task"]["model_request"],
        json!({"model":"explicit","effort":"medium"})
    );
    core::settings(
        f.data.path(),
        "codex",
        Some(&json!({"model":"new","effort":null})),
    )
    .unwrap();
    assert_eq!(
        f.run("create", "antigravity", create("changed-only"))
            .unwrap()["task"]["model_request"],
        json!({"model":"new","effort":null})
    );
    let mut checked = create("validated");
    checked["selection"] = json!({"model":"checked","effort":null});
    assert_eq!(
        f.run("create", "antigravity", checked).unwrap()["task"]["model_request"],
        json!({"model":"checked","effort":null})
    );
}
