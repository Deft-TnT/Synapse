use super::Result;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    io::{self, Read},
    path::Path,
    process::{Command, Output},
};

struct Store<'a> {
    objects: &'a Path,
    alternate: &'a Path,
}
fn command(
    root: &Path,
    index: Option<&Path>,
    store: Option<&Store>,
    args: &[&str],
) -> Result<Output> {
    let mut command = Command::new("git");
    command.current_dir(root).args([
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.splitIndex=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "gc.auto=0",
    ]);
    for (key, _) in std::env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            command.env_remove(key);
        }
    }
    if let Some(path) = index {
        command.env("GIT_INDEX_FILE", path);
    }
    if let Some(store) = store {
        command.env("GIT_OBJECT_DIRECTORY", store.objects).env(
            "GIT_ALTERNATE_OBJECT_DIRECTORIES",
            std::env::join_paths([store.alternate])?,
        );
    }
    Ok(command.args(args).output()?)
}

fn output(root: &Path, index: Option<&Path>, args: &[&str]) -> Result<Vec<u8>> {
    stored(root, index, None, args)
}
fn stored(
    root: &Path,
    index: Option<&Path>,
    store: Option<&Store>,
    args: &[&str],
) -> Result<Vec<u8>> {
    let result = command(root, index, store, args)?;
    if !result.status.success() {
        return Err(format!(
            "git {}: {}",
            args[0],
            String::from_utf8_lossy(&result.stderr)
        )
        .into());
    }
    Ok(result.stdout)
}
fn hash(path: &Path) -> Result<Value> {
    let meta = fs::symlink_metadata(path)?;
    let mut hash = Sha256::new();
    if meta.file_type().is_symlink() {
        hash.update(fs::read_link(path)?.as_os_str().as_encoded_bytes());
    } else if meta.is_file() {
        let mut input = fs::File::open(path)?;
        let mut buffer = [0; 65536];
        loop {
            let n = input.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            hash.update(&buffer[..n]);
        }
    } else {
        return Err(format!("Unsupported entry {}", path.display()).into());
    }
    Ok(
        json!({"size":meta.len(),"sha256":format!("{:x}",hash.finalize()),"link":meta.file_type().is_symlink()}),
    )
}
fn manifest(root: &Path, path: &Path, entries: &mut Map<String, Value>) -> Result<()> {
    for item in fs::read_dir(path)? {
        let item = item?;
        let p = item.path();
        if item.file_type()?.is_dir() {
            if !matches!(
                item.file_name().to_str(),
                Some(
                    ".git"
                        | "target"
                        | "dist"
                        | "node_modules"
                        | ".next"
                        | "build"
                        | "__pycache__"
                        | ".venv"
                )
            ) {
                manifest(root, &p, entries)?;
            }
        } else {
            let key = p
                .strip_prefix(root)?
                .to_str()
                .ok_or("Non-UTF8 filename")?
                .replace('\\', "/");
            entries.insert(key, hash(&p)?);
        }
    }
    Ok(())
}
pub fn capture(root: &Path, scratch: &Path) -> Result<Value> {
    let root = root.canonicalize()?;
    if scratch.canonicalize()?.starts_with(&root) {
        return Err("Snapshot storage must be outside the project".into());
    }
    if !root.ancestors().any(|p| p.join(".git").exists()) {
        let mut entries = Map::new();
        manifest(&root, &root, &mut entries)?;
        return Ok(json!({"kind":"manifest","files":entries}));
    }
    let top = String::from_utf8(output(&root, None, &["rev-parse", "--show-toplevel"])?)?;
    let top = Path::new(top.trim_end()).canonicalize()?;
    let prefix = root
        .strip_prefix(&top)?
        .to_str()
        .ok_or("Non-UTF8 project path")?
        .replace('\\', "/");
    let alternate = String::from_utf8(output(
        &root,
        None,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            "objects",
        ],
    )?)?;
    let alternate = Path::new(alternate.trim_end()).canonicalize()?;
    let objects = scratch.join("git-objects").join(format!(
        "{:x}",
        Sha256::digest(alternate.as_os_str().as_encoded_bytes())
    ));
    fs::create_dir_all(&objects)?;
    let store = Store {
        objects: &objects,
        alternate: &alternate,
    };
    let temp = tempfile::tempdir_in(scratch)?;
    let index = temp.path().join("index");
    let real = String::from_utf8(output(
        &root,
        None,
        &["rev-parse", "--path-format=absolute", "--git-path", "index"],
    )?)?;
    match fs::copy(real.trim_end(), &index) {
        Ok(_) => (),
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => return Err(e.into()),
    }
    let tracked = output(&root, Some(&index), &["ls-files", "--stage", "-z"])?;
    if tracked
        .split(|b| *b == 0)
        .any(|p| p.starts_with(b"160000 "))
    {
        return Err("Nested submodule contents need a separate audit root".into());
    }
    let flags = output(&root, Some(&index), &["ls-files", "-v", "-z"])?;
    if flags.split(|b| *b == 0).any(|s| {
        s.first()
            .is_some_and(|v| v.is_ascii_lowercase() || *v == b'S')
    }) {
        return Err("Skipped or assume-unchanged entries prevent a complete audit".into());
    }
    let sparse = command(
        &root,
        None,
        None,
        &["config", "--bool", "core.sparseCheckout"],
    )?;
    if sparse.stdout.starts_with(b"true") {
        return Err("Sparse checkouts need a complete worktree for audit".into());
    }
    let mut untracked = Map::new();
    for name in output(
        &root,
        Some(&index),
        &["ls-files", "--others", "--exclude-standard", "-z"],
    )?
    .split(|b| *b == 0)
    .filter(|p| !p.is_empty())
    {
        let name = std::str::from_utf8(name)?;
        untracked.insert(name.to_owned(), hash(&root.join(name))?);
    }
    // A clean filter is an external program. Snapshot raw worktree bytes without
    // executing repository-configured filters (including LFS).
    let filters = command(
        &root,
        None,
        None,
        &[
            "config",
            "--null",
            "--name-only",
            "--get-regexp",
            r"^filter\..*\.(clean|process|required)$",
        ],
    )?;
    if !filters.status.success() && filters.status.code() != Some(1) {
        return Err("Cannot inspect Git clean filters".into());
    }
    let mut args = Vec::new();
    for key in filters.stdout.split(|b| *b == 0).filter(|s| !s.is_empty()) {
        let key = std::str::from_utf8(key)?;
        args.push("-c".to_string());
        args.push(format!(
            "{key}={}",
            if key.ends_with(".required") {
                "false"
            } else {
                ""
            }
        ));
    }
    args.extend(["add", "-A", "--", "."].map(str::to_owned));
    stored(
        &root,
        Some(&index),
        Some(&store),
        &args.iter().map(String::as_str).collect::<Vec<_>>(),
    )?;
    let spec = format!("--prefix={prefix}/");
    let args = if prefix.is_empty() {
        vec!["write-tree"]
    } else {
        vec!["write-tree", &spec]
    };
    let tree = String::from_utf8(stored(&top, Some(&index), Some(&store), &args)?)?;
    Ok(
        json!({"kind":"git","tree":tree.trim_end(),"untracked":untracked,"objects":objects,"alternate":alternate}),
    )
}
pub fn diff(root: &Path, before: &Value, after: &Value) -> Result<Value> {
    if before["kind"] != after["kind"] {
        return Err("Project repository changed during execution".into());
    }
    if before["kind"] == "git" {
        let a = before["tree"].as_str().ok_or("Missing baseline tree")?;
        let b = after["tree"].as_str().ok_or("Missing result tree")?;
        let store = Store {
            objects: Path::new(
                before["objects"]
                    .as_str()
                    .ok_or("Missing snapshot object store")?,
            ),
            alternate: Path::new(
                before["alternate"]
                    .as_str()
                    .ok_or("Missing Git object directory")?,
            ),
        };
        let names = stored(
            root,
            None,
            Some(&store),
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--name-only",
                "-z",
                a,
                b,
            ],
        )?;
        let files = names
            .split(|v| *v == 0)
            .filter(|v| !v.is_empty())
            .map(std::str::from_utf8)
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let patch = stored(
            root,
            None,
            Some(&store),
            &["diff", "--binary", "--no-ext-diff", "--no-textconv", a, b],
        )?;
        return Ok(
            json!({"base":a,"tree":b,"files":files,"patch":String::from_utf8_lossy(&patch)}),
        );
    }
    let a = before["files"].as_object().ok_or("Missing manifest")?;
    let b = after["files"].as_object().ok_or("Missing manifest")?;
    let files = a
        .keys()
        .chain(b.keys())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter(|k| a.get(*k) != b.get(*k))
        .map(|k| json!({"path":k,"before":a.get(k),"after":b.get(k)}))
        .collect::<Vec<_>>();
    Ok(json!({"files":files,"kind":"sha256"}))
}
