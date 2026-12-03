use super::*;
use std::path::{Component, Prefix};

pub(super) fn spelling(real: PathBuf) -> Result<PathBuf> {
    if !matches!(real.components().next(), Some(Component::Prefix(p))
        if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
    {
        return Err(Failure::InvalidInput("项目必须在本机驱动器上".into()));
    }
    let text = real
        .to_str()
        .ok_or_else(|| Failure::InvalidInput("项目路径编码无效".into()))?;
    Ok(PathBuf::from(text.trim_start_matches(r"\\?\")))
}

pub fn project_key(path: &Path) -> Result<String> {
    Ok(path
        .to_str()
        .ok_or_else(|| Failure::InvalidInput("项目路径编码无效".into()))?
        .trim_start_matches(r"\\?\")
        .replace('/', "\\")
        .to_lowercase())
}
