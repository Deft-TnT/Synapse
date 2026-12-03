//! Product inventory, selected before any collector or watcher starts.
use crate::{account::Provider, Agent, ACCOUNTS, ALL};
use serde::Deserialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    LazyLock,
};

#[derive(Deserialize)]
struct Entry {
    id: String,
}
static SYNAPSE: AtomicBool = AtomicBool::new(false);
static IDS: LazyLock<Vec<Entry>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../packages/protocol/synapse-agents.json"
    ))
    .expect("product registry")
});
static ACTIVE: LazyLock<Vec<&Agent>> = LazyLock::new(|| {
    IDS.iter()
        .map(|entry| crate::by_id(&entry.id).expect("registered adapter"))
        .collect()
});
static READERS: LazyLock<Vec<&Provider>> = LazyLock::new(|| {
    ACCOUNTS
        .iter()
        .copied()
        .filter(|p| IDS.iter().any(|entry| entry.id == p.id))
        .collect()
});

pub fn select_synapse() {
    agent_hud_l10n::use_synapse_brand();
    SYNAPSE.store(true, Ordering::Release);
}
pub fn selected() -> bool {
    SYNAPSE.load(Ordering::Acquire)
}
pub fn agents() -> &'static [&'static Agent] {
    if selected() {
        &ACTIVE
    } else {
        ALL
    }
}
pub fn readers() -> &'static [&'static Provider] {
    if selected() {
        &READERS
    } else {
        ACCOUNTS
    }
}
pub fn allows(agent: &str) -> bool {
    !selected() || IDS.iter().any(|entry| entry.id == agent)
}
