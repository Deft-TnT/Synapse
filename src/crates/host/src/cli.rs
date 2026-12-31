//! Installed CLI routes execute before Tauri, accounts, hooks or window creation.
pub(super) use agent_hud_runtime::packaged as resource;
use std::process::Command;
pub fn entry(arguments: &[String]) -> Option<i32> {
    // Chrome starts the app as the browser extension's native host.
    if let Some(status) = crate::inspect::relay(arguments) {
        return Some(status);
    }
    if !arguments.iter().skip(1).any(|arg| arg == "--mcp") {
        return None;
    }
    let Some(server) = resource("agent-hud-mcp") else {
        eprintln!("The installed MCP relay is missing. Build the app's packaged resources before using --mcp.");
        return Some(1);
    };
    let mut command = Command::new(server);
    command.env_remove("SYNAPSE_LAUNCHER");
    if let Ok(executable) = std::env::current_exe() {
        command.env("SYNAPSE_LAUNCHER", executable);
    }
    if let Some(engine) = resource("agent-hud-engine") {
        command.env("AGENTHUD_ENGINE", engine);
    }
    // The client whose entry started the server, as Agent HUD wrote it there;
    // never one inherited from whatever started that client.
    match started_by(arguments) {
        Some(client) => command.env(STARTED_BY, client.id()),
        None => command.env_remove(STARTED_BY),
    };
    for (flag, key) in [
        ("--caller", "SYNAPSE_CALLER"),
        ("--credential", "SYNAPSE_CREDENTIAL"),
    ] {
        command.env_remove(key);
        if let Some(pair) = arguments.windows(2).find(|pair| pair[0] == flag) {
            command.env(key, &pair[1]);
        }
    }
    command.env_remove("SYNAPSE_HARNESS_CHANNEL");
    if let Ok(data) = agent_hud_runtime::local_tools_directory() {
        if arguments.iter().any(|arg| arg == "--caller") {
            crate::collaboration::agy::configure(&mut command, &data);
        }
        command.env("AGENTHUD_DATA_DIR", &data);
        command.env(
            "SYNAPSE_HARNESS_CHANNEL",
            agent_hud_runtime::deepseek_plugin::channel_directory(&data),
        );
    }
    if let Ok(home) = agent_hud_runtime::home_directory() {
        if let Some(path) = crate::client_cli::executable("claudeCode", &home) {
            command.env("SYNAPSE_CLAUDE_BIN", path);
        }
        if let Some(path) = crate::client_cli::executable("codex", &home) {
            command.env("SYNAPSE_CODEX_BIN", path);
        }
    }
    Some(serve(command))
}
/// Where the MCP server finds the client whose entry started it.
const STARTED_BY: &str = "AGENTHUD_MCP_CLIENT";
/// The client an entry names after `--mcp` (`Client::server_args`); none for
/// an entry written before entries named one, or by hand.
fn started_by(arguments: &[String]) -> Option<agent_hud_runtime::hud_tools::Client> {
    use agent_hud_runtime::hud_tools::{Client, CLIENT_ARGUMENT};
    arguments
        .iter()
        .skip(1)
        .find_map(|argument| argument.strip_prefix(CLIENT_ARGUMENT))
        .and_then(Client::from_id)
}
// Each host runs the MCP server in the relay's place where it can.
#[cfg(unix)]
#[path = "cli/unix.rs"]
mod host;
#[cfg(windows)]
#[path = "cli/windows.rs"]
mod host;
use host::serve;

#[cfg(test)]
mod tests {
    use super::started_by;
    use agent_hud_runtime::hud_tools::{Client, CLIENTS};

    /// Each entry Agent HUD writes names its client to the server; an older
    /// entry, or a name Agent HUD does not know, names none.
    #[test]
    fn the_server_knows_the_client_whose_entry_started_it() {
        for client in CLIENTS {
            let arguments = std::iter::once("Agent HUD".to_owned())
                .chain(client.server_args())
                .collect::<Vec<_>>();
            assert_eq!(started_by(&arguments), Some(client));
        }
        let plain = ["Agent HUD".to_owned(), "--mcp".to_owned()];
        assert_eq!(started_by(&plain), None);
        let unknown = [plain[0].clone(), plain[1].clone(), "--client=other".into()];
        assert_eq!(started_by(&unknown), None);
        assert_eq!(Client::DeepSeek.server_args()[1], "--client=deepseek");
    }
}
