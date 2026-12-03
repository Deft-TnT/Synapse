use super::*;

#[test]
fn a_delegated_harness_session_starts_in_an_unlisted_local_folder_once() {
    let fixture = StartFixture::new();
    let channel = fixture.root.join("deepseek-channel");
    crate::os::private_directory(&channel.join("hosts")).unwrap();
    fixture.install("DeepSeek Harness.app", false, true);
    let mut starts = fixture
        .starts()
        .with_deepseek_channel(Some(DeepSeekChannel::new(channel.clone())));
    starts.update_offers(&harness_sessions(&fixture));
    let project = fixture.root.join("FreshFolder");
    fs::create_dir(&project).unwrap(); // plain directory
    let mut request = harness_request(&fixture);
    // The authenticated task store supplies the physical directory. Windows CI's
    // TEMP can use a short alias for that directory.
    let verified = local_project(&project).unwrap();
    request.folder = verified.to_string_lossy().into_owned();
    assert!(matches!(
        starts.start(request.clone()),
        Err(Failure::Rejected(_))
    ));
    let fixture_host = harness_host(
        &channel,
        Duration::from_millis(160),
        json!({"takenAt":1,"sessionId":HARNESS_SESSION,"startedAt":2}),
    );
    let receipt = starts.start_delegated_deepseek(request.clone()).unwrap();
    assert_eq!(receipt.state, "started");
    assert_eq!(
        receipt.session_id,
        Some(format!("deepseek:{HARNESS_SESSION}"))
    );
    let sent = fixture_host.join().unwrap();
    assert_eq!(sent["id"], REQUEST);
    assert_eq!(sent["cwd"], json!(verified));
    assert_eq!(fixture.fake.opened(), ["dsh://open"]);
    if std::path::MAIN_SEPARATOR == '\\' {
        request.folder = format!(r"\\?\{}", request.folder.to_uppercase());
    }
    assert_eq!(
        starts.start_delegated_deepseek(request).unwrap().session_id,
        receipt.session_id
    );
    assert_eq!(fixture.fake.opened().len(), 1);
}
