use serde_json::Value;

pub(crate) fn configure(_: &mut std::process::Command, _: &std::path::Path) {}

pub(super) fn open_original(
    _: &std::path::Path,
    _: &std::path::Path,
    _: &std::path::Path,
    _: &str,
) -> Result<(), String> {
    Err("请在项目目录使用 agy --conversation 打开原对话".into())
}

pub(super) fn settings(_: &std::path::Path, _: Option<&Value>) -> Result<Value, String> {
    Err("请在系统 PATH 中配置 agy。".into())
}
