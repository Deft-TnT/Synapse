use agent_hud_agents::{product, split};
#[test]
fn product_inventory_gates_discovery_accounts_and_split_clients() {
    product::select_synapse();
    let ids: Vec<_> = product::agents().iter().map(|a| a.id).collect();
    assert_eq!(ids, ["antigravity", "codex", "deepseek", "claude"]);
    for a in product::agents() {
        assert!(split::agent_on(a.id, &|_| None));
        assert!(!split::agent_on(a.id, &|_| Some(false)));
    }
    for a in agent_hud_agents::ALL {
        if !ids.contains(&a.id) {
            assert!(!split::agent_on(a.id, &|_| Some(true)));
            assert!(!product::readers().iter().any(|reader| reader.id == a.id));
        }
    }
}
