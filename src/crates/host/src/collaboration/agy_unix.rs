use serde_json::Value;

pub(crate) fn configure(_: &mut std::process::Command, _: &std::path::Path) {}

pub(super) fn settings(_: &std::path::Path, _: Option<&Value>) -> Result<Value, String> {
    Err("请在系统 PATH 中配置 agy。".into())
}
