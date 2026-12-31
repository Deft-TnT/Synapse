use super::{
    baseline,
    store::{load, required, save},
    Result,
};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};
use std::path::Path;

// Called inside BEGIN IMMEDIATE. A dispatch reservation survives process death.
pub(super) fn claim(tx: &Transaction<'_>, root: &Path, t: &mut Value) -> Result<bool> {
    if t["state"] != "QUEUED" || super::continuation::busy(tx, t)? {
        return Ok(false);
    }
    let id = required(t, "task_id")?;
    let project = required(t, "project")?;
    let parent = t["parent_task_id"].as_str();
    if t["access"] != "read" {
        let mut ancestors = std::collections::HashSet::new();
        let mut ancestor = parent.map(str::to_owned);
        while let Some(id) = ancestor {
            let a = load(tx, &id)?;
            ancestor = a["parent_task_id"].as_str().map(str::to_owned);
            ancestors.insert(id);
        }
        let mut query = tx.prepare(
            "SELECT body FROM tasks WHERE json_extract(body,'$.project')=? ORDER BY rowid",
        )?;
        let mut earlier = true;
        let mut rows = query.query([project])?;
        while let Some(row) = rows.next()? {
            let other: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
            if other["task_id"] == id {
                earlier = false;
                continue;
            }
            if other["access"] == "read" {
                continue;
            }
            let is_parent = other["task_id"]
                .as_str()
                .is_some_and(|p| ancestors.contains(p));
            if !is_parent
                && (held(&other) || (parent.is_none() && earlier && other["state"] == "QUEUED"))
            {
                return Ok(false);
            }
        }
    }
    if let Some(parent_id) = parent {
        let mut p = load(tx, parent_id)?;
        if p["suspended_by"].as_str() != Some(id)
            && !matches!(p["state"].as_str(), Some("EXECUTING" | "REVISING"))
        {
            return Err("Parent session is no longer executing".into());
        }
        if p["suspended_by"].is_null() {
            p["resume_state"] = p["state"].clone();
            p["suspended_by"] = json!(id);
            save(tx, &mut p, "PAUSED")?;
        }
    }
    if t["route"] == "visible" {
        t["receiver_until"] = json!(super::store::now() + super::visible::TTL);
    } else {
        t["baseline_snapshot"] = baseline::capture(Path::new(project), root)?;
    }
    let revision = t["queued_revision"] == true;
    t["queued_revision"] = Value::Null;
    t["write_reserved"] = json!(t["access"] != "read");
    let next = if t["route"] == "visible" {
        "AWAITING_RECEIVER"
    } else if revision {
        "REVISING"
    } else {
        "DISPATCHED"
    };
    if t["route"] != "visible" {
        let question = if revision { &t["revision"] } else { &t["task"] };
        let extra = prompt(t, revision)
            .chars()
            .count()
            .saturating_sub(question.as_str().unwrap_or("").chars().count());
        t["handoff_chars"] = json!(extra);
    }
    save(tx, t, next)?;
    Ok(true)
}
fn held(t: &Value) -> bool {
    t["write_reserved"].as_bool().unwrap_or_else(|| {
        matches!(
            t["state"].as_str(),
            Some("EXECUTING" | "DISPATCHED" | "REVISING")
        ) || (t["state"] == "DELIVERY_UNCERTAIN" && t["report"].is_null())
    })
}
pub(super) fn settle_parent(tx: &Transaction<'_>, t: &Value) -> Result<()> {
    if let Some(parent) = t["parent_task_id"].as_str() {
        let mut p = load(tx, parent)?;
        if p["state"] == "PAUSED" && p["suspended_by"] == t["task_id"] {
            p["suspended_by"] = Value::Null;
            let next = if t["state"] == "COMPLETED" {
                p["resume_state"].as_str().unwrap_or("EXECUTING").to_owned()
            } else {
                p["error"] = json!("Child task stopped before acceptance");
                "PAUSED".into()
            };
            save(tx, &mut p, &next)?;
        }
    }
    Ok(())
}
pub(super) fn prompt(t: &Value, revision: bool) -> String {
    let id = t["task_id"].as_str().unwrap_or_default();
    let work = if revision { &t["revision"] } else { &t["task"] };
    if t["origin"]["client"] == "synapse" && t["executor"]["client"] == "deepseek" {
        return format!(
            "只读，不改文件或委派，直接简答，无需调用协作工具。\n{}",
            work.as_str().unwrap_or_default()
        );
    }
    if t["origin"]["client"] == "synapse" {
        return format!(
            "只读，勿修改或委派。直接简答，勿调用 Synapse。\n{}",
            work.as_str().unwrap_or_default()
        );
    }
    if !revision && t["access"] == "read" && t["review"] == false && t["round"] == 0 {
        return short_prompt(t, id, work.as_str().unwrap_or_default());
    }
    let contract = json!({
        "tool":"submit_result",
        "arguments":{
            "task_id":id,
            "message_id":format!("result-{id}-{}", t["round"].as_u64().unwrap_or(0)),
            "report":{"work":"Replace with your summary","files":[],"tests":[],"issues":[],"deviations":[],"risks":[]}
        }
    });
    let scope = if t["access"] == "read" {
        "Read-only analysis. Do not change project files."
    } else {
        "Only edit the approved task scope."
    };
    format!(
        "Synapse Task {id}\n{}\nAcceptance: {}\n{scope}\n\
        Call the Synapse MCP submit_result tool directly before ending the turn. \
        This contract has the complete return format; do not run shell commands to read an external SKILL.md. \
        Replace the report summary and populate the arrays as needed. Each tests entry has command, outcome (passed, failed, or skipped), and details. \
        For a blocker call report_blocker with task_id, a distinct message_id, state and error.\n\
        <synapse_return_contract>{contract}</synapse_return_contract>",
        work.as_str().unwrap_or_default(),
        t["acceptance"],
    )
}

// No duplicate identifiers, empty report arrays or schema tutorial for a
// question. The receiving MCP fills in the retry key and empty lists.
fn short_prompt(t: &Value, id: &str, work: &str) -> String {
    let mut lines = Vec::new();
    // The Harness plugin uses this header to associate its native receipt.
    if t["executor"]["client"] == "deepseek" {
        lines.push(format!("Synapse Task {id}"));
    }
    lines.push(work.to_owned());
    if let Some(req) = t["requirement"].as_str() {
        if !matches!(req, "" | "仅执行指定的只读任务") && req != work {
            lines.push(format!("要求 {req}"));
        }
    }
    if let Some(criteria) = t["acceptance"].as_array() {
        if !criteria.is_empty() && t["acceptance"] != json!(["回答问题并注明依据或无法验证的部分"])
        {
            lines.push(format!("验收 {}", t["acceptance"]));
        }
    }
    let args = json!({"task_id":id,"report":{"work":"替换为结论及依据，不确定处请注明"}});
    lines.push(format!(
        "只读，勿改文件。受阻用 report_blocker。完成前必须调用 synapse.submit_result({args})"
    ));
    lines.join("\n")
}

pub(super) fn canonical_project(project: &str) -> Result<String> {
    use agent_hud_platform::delivery::{local_project, project_key};
    Ok(project_key(&local_project(Path::new(project))?)?)
}

pub(super) fn queued(tx: &Transaction<'_>, actor: &Value) -> Result<Vec<Value>> {
    let mut q=tx.prepare("SELECT body FROM tasks WHERE json_extract(body,'$.state')='QUEUED' AND json_extract(body,'$.project')=? ORDER BY rowid")?;
    let mut list = Vec::new();
    let mut rows = q.query(params![actor["project"].as_str()])?;
    while let Some(row) = rows.next()? {
        let v: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if super::same(&v["origin"], actor)
            || (v["queued_revision"] == true && super::same(&v["reviewer"], actor))
        {
            list.push(json!({"task_id":v["task_id"],"target":v["executor"]["client"]}));
        }
    }
    Ok(list)
}

#[cfg(test)]
mod prompt_tests {
    use super::*;

    fn question() -> Value {
        json!({
            "task_id":"12345678-1234-4234-8234-123456789abc",
            "access":"read", "review":false, "round":0, "task":"32+25",
            "executor":{"client":"codex"}, "requirement":"仅执行指定的只读任务",
            "acceptance":["回答问题并注明依据或无法验证的部分"]
        })
    }

    #[test]
    fn question_has_one_native_id_and_a_complete_minimal_return_call() {
        let mut t = question();
        for target in ["codex", "antigravity", "deepseek", "claude"] {
            t["executor"]["client"] = json!(target);
            let text = prompt(&t, false);
            let (before, call) = text.rsplit_once("synapse.submit_result(").unwrap();
            assert!(
                before.contains("32+25")
                    && before.contains("勿改文件")
                    && before.contains("report_blocker")
            );
            let args: Value = serde_json::from_str(call.strip_suffix(')').unwrap()).unwrap();
            assert_eq!(args["task_id"], t["task_id"]);
            assert!(args["report"]["work"].is_string());
            assert_eq!(args["report"].as_object().unwrap().len(), 1);
            assert!(args.get("message_id").is_none());
            let id = t["task_id"].as_str().unwrap();
            if target == "deepseek" {
                assert!(text.starts_with(&format!("Synapse Task {id}")));
            } else {
                assert_eq!(text.matches(id).count(), 1);
                assert!(text.chars().count() < 184);
            }
        }
    }

    #[test]
    fn compact_prompts_keep_explicit_criteria_and_never_replace_the_development_contract() {
        let mut t = question();
        t["requirement"] = json!("Use metric units");
        t["acceptance"] = json!(["cite a file", "name the limit"]);
        let text = prompt(&t, false);
        for term in ["Use metric units", "cite a file", "name the limit"] {
            assert!(text.contains(term));
        }
        for (key, value) in [
            ("review", json!(true)),
            ("access", json!("write")),
            ("round", json!(1)),
        ] {
            let mut dev = t.clone();
            dev[key] = value;
            let full = prompt(&dev, false);
            assert!(full.contains("<synapse_return_contract>"));
            for key in [
                "message_id",
                "deviations",
                "issues",
                "files",
                "risks",
                "tests",
                "work",
            ] {
                assert!(full.contains(key));
            }
        }
        t["revision"] = json!("repair");
        let revision = prompt(&t, true);
        assert!(revision.contains("repair") && revision.contains("message_id"));
    }
}
