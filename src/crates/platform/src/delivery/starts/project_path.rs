use super::*;

#[cfg(windows)]
#[path = "project_path_windows.rs"]
mod native;
#[cfg(unix)]
#[path = "project_path_unix.rs"]
mod native;

pub use native::project_key;

pub fn local_project(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() {
        return Err(Failure::InvalidInput("项目路径必须是本机绝对目录".into()));
    }
    let real = fs::canonicalize(path)?;
    if !real.is_dir() {
        return Err(Failure::InvalidInput("项目路径必须是现有目录".into()));
    }
    native::spelling(real)
}
