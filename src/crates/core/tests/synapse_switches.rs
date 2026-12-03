use agent_hud_core::AgentHudCore;
use serde_json::{json, Value};

#[test]
fn product_switches_its_entire_client_family_and_restores_it_on_restart() {
    agent_hud_agents::product::select_synapse();
    let temp = tempfile::tempdir().unwrap();
    let load = || AgentHudCore::new(Vec::new(), temp.path().to_path_buf());
    let mut core = load();
    let initial = core.request("snapshot", json!({})).unwrap();
    let providers = initial["providers"].as_array().unwrap();
    assert_eq!(providers.len(), agent_hud_agents::product::agents().len());
    assert!(providers.iter().all(|p| p["enabled"] == true));
    let set = |id, enabled| json!({"id":id,"enabled":enabled,"wholeAgent":true});
    let check = |snapshot: &Value, expected| {
        let clients = snapshot["clients"].as_array().unwrap();
        let codex: Vec<_> = clients
            .iter()
            .filter(|row| row["agent"] == "codex")
            .collect();
        assert!(codex.len() > 1);
        assert!(codex.iter().all(|row| row["enabled"] == expected));
        assert!(clients
            .iter()
            .filter(|row| row["agent"] != "codex")
            .all(|row| row["enabled"] == true));
    };
    assert!(core.request("set_provider", set("cursor", true)).is_err());
    check(
        &core.request("set_provider", set("codex", false)).unwrap(),
        false,
    );
    drop(core);
    let mut core = load();
    check(&core.request("snapshot", json!({})).unwrap(), false);
    check(
        &core.request("set_provider", set("codex", true)).unwrap(),
        true,
    );
}
