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
