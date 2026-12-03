use super::*;
#[test]
fn windows_statusline_connects_and_restores_only_its_own_config() {
    let temp = tempfile::tempdir().unwrap();
    let mut runtime = isolated(temp.path());
    delegate(&runtime, temp.path());
    assert_eq!(status(&mut runtime)["installable"], true);
    let path = temp.path().join("home/settings.json");
    fs::write(&path, br#"{"theme":"dark"}"#).unwrap();
    set_paths(&mut runtime, json!([path])).unwrap();
    assert!(read(&path)["statusLine"]["command"]
        .as_str()
        .unwrap()
        .contains("--antigravity-statusline-hook"));
    set_paths(&mut runtime, json!([])).unwrap();
    assert_eq!(read(&path), json!({"theme":"dark"}));
    let original = br#"{"statusLine":{"command":"echo custom"}}"#;
    fs::write(&path, original).unwrap();
    assert!(set_paths(&mut runtime, json!([path])).is_err());
    assert_eq!(fs::read(&path).unwrap(), original);
}
