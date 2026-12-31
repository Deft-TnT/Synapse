//! The optional official agy CLI on Windows is separate from the desktop launcher.
//! Its path belongs to this Synapse profile, never to the current project.
use serde_json::{json, Value};
use std::{
    fs,
    io::ErrorKind,
    path::{Component, Path, Prefix},
    process::Command,
};

const FILE: &str = "agy-cli.json";

fn read(dir: &Path) -> Result<Option<String>, String> {
    match fs::read(dir.join(FILE)) {
        Ok(data) => serde_json::from_slice(&data)
            .map_err(|_| "无法读取 agy 路径，请在设置中重新保存。".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(_) => Err("无法读取 agy 路径，请检查 Synapse 数据目录。".into()),
    }
}

fn local_executable(p: &Path) -> bool {
    p.is_absolute()
        && matches!(p.components().next(),Some(Component::Prefix(prefix)) if matches!(prefix.kind(),Prefix::Disk(_)))
        && p.components().all(|c| !matches!(c, Component::ParentDir))
        && p.file_name()
            .is_some_and(|f| f.eq_ignore_ascii_case("agy.exe"))
}

/// Validate before saving and again on use. Never substitute another binary
/// when an explicit choice disappears.
fn valid(path: &str) -> bool {
    let p = Path::new(path);
    local_executable(p) && p.symlink_metadata().is_ok_and(|m|m.is_file()&&!m.file_type().is_symlink())
   && p.canonicalize().is_ok_and(|actual| matches!(actual.components().next(),Some(Component::Prefix(pre)) if matches!(pre.kind(),Prefix::Disk(_)|Prefix::VerbatimDisk(_))))
}

pub(super) fn settings(dir: &Path, values: Option<&Value>) -> Result<Value, String> {
    if let Some(v) = values {
        let raw = v["path"]
            .as_str()
            .ok_or("需要 agy 路径")?
            .trim()
            .trim_matches('"');
        let selected = (!raw.is_empty()).then_some(raw);
        if selected.is_some_and(|path| !valid(path)) {
            return Err("请选择本机已安装的官方 agy.exe，使用含盘符的完整路径。".into());
        }
        agent_hud_runtime::delivery::atomic_json(&dir.join(FILE), &selected)
            .map_err(|e| e.to_string())?;
    }
    let selected = read(dir)?;
    Ok(json!({"path":selected,"missing":selected.as_deref().is_some_and(|p|!valid(p))}))
}

pub(crate) fn configure(cmd: &mut Command, data: &Path) {
    crate::synapse::platform::agy_proxy(cmd);
    cmd.env_remove("SYNAPSE_AGY_INVALID");
    match read(&data.join("collaboration")) {
        Ok(Some(path)) if valid(&path) => {
            cmd.env("SYNAPSE_AGY_BIN", path);
        }
        Ok(None) => (),
        _ => {
            cmd.env("SYNAPSE_AGY_INVALID", "1");
        }
    }
}

// Explicit, local user action only. Never run a shell, an executable picked
// by a task, or a relative program from the project's working directory.
pub(super) fn open_original(
    dir: &Path,
    home: &Path,
    project: &Path,
    session: &str,
) -> Result<(), String> {
    use std::{env, os::windows::process::CommandExt, path::PathBuf};
    let path = match read(dir)? {
        Some(path) if valid(&path) => PathBuf::from(path),
        Some(_) => return Err("已配置的 agy 路径失效，请在设置中重新选择。".into()),
        None => {
            let mut candidates = Vec::new();
            if let Some(local) = env::var_os("LOCALAPPDATA") {
                candidates.push(PathBuf::from(local).join("agy/bin"));
            }
            candidates.push(home.join(".local/bin"));
            if let Some(paths) = env::var_os("PATH") {
                candidates.extend(env::split_paths(&paths));
            }
            candidates
                .into_iter()
                .map(|p| p.join("agy.exe"))
                .find(|p| {
                    p.to_str().is_some_and(valid)
                        && !p.starts_with(project)
                        && p.canonicalize().is_ok_and(|exe| {
                            project
                                .canonicalize()
                                .is_ok_and(|root| !exe.starts_with(root))
                        })
                })
                .ok_or("未找到 agy.exe，请在设置中选择官方 CLI 路径。")?
        }
    };
    let mut cmd = Command::new(path);
    cmd.current_dir(project)
        .args(["--no-server", "--conversation", session])
        .env("AGY_CLI_DISABLE_AUTO_UPDATE", "true")
        .creation_flags(0x0000_0010); // CREATE_NEW_CONSOLE
    for key in [
        "SYNAPSE_CALLER",
        "SYNAPSE_CREDENTIAL",
        "SYNAPSE_LAUNCHER",
        "ANTIGRAVITY_LS_ADDRESS",
        "ANTIGRAVITY_CSRF_TOKEN",
        "ANTIGRAVITY_PROJECT_ID",
        "ANTIGRAVITY_CONVERSATION_ID",
        "CODEX_THREAD_ID",
    ] {
        cmd.env_remove(key);
    }
    crate::synapse::platform::agy_proxy(&mut cmd);
    if env::var_os("HTTPS_PROXY").is_none() && env::var_os("ALL_PROXY").is_none() {
        let proxy = cmd
            .get_envs()
            .find(|(k, _)| *k == "SYNAPSE_AGY_PROXY")
            .and_then(|(_, v)| v)
            .map(|v| v.to_owned());
        if let Some(value) = proxy {
            cmd.env("HTTPS_PROXY", value);
        }
    }
    cmd.env_remove("SYNAPSE_AGY_PROXY");
    let mut child = cmd
        .spawn()
        .map_err(|_| "无法启动反重力原对话，请检查 agy 路径与版本。")?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn switching_the_cli_cannot_publish_a_previous_profiles_usage() {
        let cache = super::super::AgyUsage::default();
        let request = std::time::Instant::now();
        cache.0.lock().unwrap().0 = Some(request);
        assert!(cache.commit(request, &json!({"remaining":42})));
        cache.clear();
        assert!(!cache.commit(request, &json!({"remaining":99})));
        assert!(cache.0.lock().unwrap().1.is_null());
    }
    #[test]
    fn custom_cli_is_local_and_clears_without_touching_user_path() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        for filename in [
            r"relative\agy.exe",
            r"\\server\share\agy.exe",
            r"C:agy.exe",
            r"C:\safe\..\agy.exe",
            r"C:\tool.cmd",
            r"C:\agy.exe /option",
        ] {
            assert!(!local_executable(Path::new(filename)));
        }
        assert!(settings(d, Some(&json!({"path":"missing.exe"}))).is_err());
        let path = d.join("agy.exe");
        fs::write(&path, []).unwrap();
        assert_eq!(
            settings(d, Some(&json!({"path":path}))).unwrap()["path"],
            json!(path)
        );
        fs::remove_file(path).unwrap();
        assert_eq!(settings(d, None).unwrap()["missing"], true);
        assert!(settings(d, Some(&json!({"path":""}))).unwrap()["path"].is_null());
    }
}
