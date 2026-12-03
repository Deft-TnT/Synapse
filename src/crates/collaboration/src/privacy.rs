use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

static SECRETS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
    r"(?is)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
    r#"(?i)(?:authorization|bearer|(?:[a-z0-9_-]+[_-])?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|csrf[_-]?token|token|credential|password|client_secret))["']?\s*(?:[:=]\s*|\s+)["']?(?:bearer\s+)?[^\s"',;}\]]+"#,
    r"\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{12,}",
    r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+",
].iter().map(|v|Regex::new(v).unwrap()).collect()
});

pub fn text(input: &str) -> String {
    let mut out = input.to_owned();
    for pattern in SECRETS.iter() {
        out = pattern.replace_all(&out, "[REDACTED]").into_owned();
    }
    out
}
pub fn clean(v: &mut Value) {
    match v {
        Value::String(s) => *s = text(s),
        Value::Array(a) => a.iter_mut().for_each(clean),
        Value::Object(o) => {
            for (k, r) in o {
                let key = k.to_ascii_lowercase().replace(['-', '_'], "");
                if [
                    "token",
                    "apikey",
                    "csrf",
                    "credential",
                    "password",
                    "authorization",
                    "clientsecret",
                ]
                .iter()
                .any(|p| key.ends_with(p))
                {
                    *r = Value::String("[REDACTED]".into());
                } else {
                    clean(r);
                }
            }
        }
        _ => {}
    }
}
pub fn local(root: &std::path::Path, v: &mut Value) {
    clean(v);
    let mut secrets: Vec<_> = super::AGENTS
        .iter()
        .filter_map(|id| std::fs::read_to_string(root.join(format!("{id}.key"))).ok())
        .collect();
    for var in [
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "ANTIGRAVITY_CSRF_TOKEN",
        "DEEPSEEK_API_KEY",
        "SYNAPSE_CREDENTIAL",
    ] {
        if let Ok(secret) = std::env::var(var) {
            secrets.push(secret);
        }
    }
    fn mask(v: &mut Value, values: &[String]) {
        match v {
            Value::String(s) => {
                for x in values.iter().filter(|x| x.len() >= 8) {
                    if s.contains(x) {
                        *s = s.replace(x, "[REDACTED]");
                    }
                }
            }
            Value::Array(a) => a.iter_mut().for_each(|x| mask(x, values)),
            Value::Object(o) => o.values_mut().for_each(|x| mask(x, values)),
            _ => {}
        }
    }
    mask(v, &secrets);
}
