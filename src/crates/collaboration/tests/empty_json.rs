use serde_json::{json, Value};
use std::{fs, path::Path};
use synapse_collaboration::install::{manage, Paths};

#[test]
fn empty_and_bom_json_survive_the_entire_install_lifecycle() {
    for agent in ["antigravity", "claude"] {
        for initial in [
            "",
            " \r\n\t",
            "\u{feff}",
            "\u{feff}  \n",
            "\u{feff}{\"keep\":1,\"mcpServers\":{\"other\":{}}}",
        ] {
            let temp = tempfile::tempdir().unwrap();
            let paths = Paths {
                config: temp.path().join("settings.json"),
                skills: temp.path().join("skills"),
            };
            let root = temp.path().join("data");
            fs::write(&paths.config, initial).unwrap();
            let action = |a| manage(&root, agent, &paths, Path::new("Synapse.exe"), a).unwrap();
            assert_eq!(action("check")["configured"], false);
            assert_eq!(fs::read_to_string(&paths.config).unwrap(), initial);
            action("install");
            assert_eq!(action("check")["configured"], true);
            let installed = fs::read(&paths.config).unwrap();
            assert_eq!(action("update")["changed"], false);
            assert_eq!(fs::read(&paths.config).unwrap(), installed);
            action("uninstall");
            assert_eq!(action("check")["configured"], false);
            let final_doc: Value =
                serde_json::from_slice(&fs::read(&paths.config).unwrap()).unwrap();
            assert!(final_doc["mcpServers"].get("synapse").is_none());
            if initial.contains("keep") {
                assert_eq!(final_doc, json!({"keep":1,"mcpServers":{"other":{}}}));
            }
        }
    }
}
#[test]
fn malformed_nonempty_json_is_preserved_without_creating_a_skill() {
    let temp = tempfile::tempdir().unwrap();
    let paths = Paths {
        config: temp.path().join("settings.json"),
        skills: temp.path().join("skills"),
    };
    let original = "\u{feff}{\"other\":";
    fs::write(&paths.config, original).unwrap();
    assert!(manage(
        temp.path(),
        "antigravity",
        &paths,
        Path::new("Synapse.exe"),
        "install"
    )
    .is_err());
    assert_eq!(fs::read_to_string(&paths.config).unwrap(), original);
    assert!(!paths.skills.exists());
}
