use super::*;

#[test]
fn inspector_returns_only_local_counts_and_no_transcript_or_paths() {
    let temp = tempfile::tempdir().unwrap();
    let mut core = AgentHudCore::new(Vec::new(), temp.path().to_owned());
    core.seed_demo(
        chrono::Utc::now().timestamp_millis(),
        None,
        &mut DemoSessions::default(),
    )
    .unwrap();
    let snapshot = core.render_snapshot().unwrap();
    let row = snapshot["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == "s2")
        .unwrap();
    let args = json!({"id":"s2","source":"codex","usageOnly":true});
    let data = core.request("session_detail", args.clone()).unwrap();
    assert_eq!(data["usage"]["total"], row["tokens"]);
    assert!(data["turnBars"]["count"]
        .as_u64()
        .is_some_and(|n| (1..=64).contains(&n)));
    assert_eq!(data.as_object().unwrap().len(), 5);
    let result = data.to_string();
    for field in [
        "messages",
        "title",
        "cwd",
        "logPath",
        "sessionId",
        "transcript",
        "conversation",
        "calls",
    ] {
        assert!(!result.contains(field));
    }
    for (source, id) in [("antigravity", "s2"), ("codex", "absent")] {
        let empty = core
            .request(
                "session_detail",
                json!({"id":id,"source":source,"usageOnly":true}),
            )
            .unwrap();
        assert!(empty.is_null());
    }
    let detail = core.request("session_detail", json!({"id":"s2"})).unwrap();
    let counts = data["usage"].as_object().unwrap();
    assert_eq!(counts.len(), 6);
    for field in [
        "total",
        "input",
        "output",
        "reasoning",
        "cacheRead",
        "cacheWrite",
    ] {
        assert!(counts[field].is_u64());
        assert_eq!(counts[field], detail["usage"][field]);
    }
    assert_eq!(data["contextTokens"], detail["contextTokens"]);
    assert_eq!(data["turnCount"], detail["turnCount"]);
}
