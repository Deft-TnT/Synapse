use super::*;

pub(super) fn spelling(real: PathBuf) -> Result<PathBuf> {
    Ok(real)
}

pub fn project_key(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| Failure::InvalidInput("项目路径编码无效".into()))
}
