pub mod baseline;
mod create;
pub mod dispatch;
pub mod install;
pub mod privacy;
mod scheduler;
pub mod skills;
mod store;
use rusqlite::TransactionBehavior;
use serde_json::{json, Value};
use std::path::Path;
use store::{authenticate, db, load, now, public_task, required, same, save};
pub use store::{events, rows, seen, settings};
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
pub const AGENTS: [&str; 4] = ["codex", "claude", "antigravity", "deepseek"];
pub fn operate(root: &Path, request: &Value) -> Result<Value> {
    let agent = authenticate(root, request)?;
    let action = required(request, "action")?;
    let mut c = db(root)?;
    if action == "connected" {
        return store::reconnect(&c, agent);
    }
    if action == "defaults" {
        return settings(root, required(request, "target")?, None);
    }
    if action == "locate" {
        return dispatch::locate(&c, agent, &request["params"]);
    }
    let mut bound = request["actor"].clone();
    bound["project"] = json!(scheduler::canonical_project(required(&bound, "project")?)?);
    let actor = &bound;
    if actor["client"] != agent {
        return Err("Caller mismatch".into());
    }
    required(actor, "sessionId")?;
    let project = required(actor, "project")?;
    let mut safe = request["params"].clone();
    create::normalize_params(project, &mut safe)?;
    privacy::local(root, &mut safe);
    let p = &safe;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if action == "queued" {
        return Ok(json!({"tasks":scheduler::queued(&tx, actor)?}));
    }
    let key = json!([agent, actor["sessionId"], project]).to_string();
    let mid = p["message_id"].as_str().unwrap_or("");
    let (payload, replayed) = store::replay(&tx, &key, mid, action, p)?;
    if let Some(value) = replayed {
        return Ok(value);
    }
    let t = if action == "create" {
        create::create(&tx, root, actor, p)?
    } else {
        let mut t = load(&tx, required(p, "task_id")?)?;
        let owner = same(&t["origin"], actor);
        let reviewer = same(&t["reviewer"], actor);
        let executor = same(&t["executor"], actor);
        if t["project"] != project || !(owner || executor || reviewer) {
            return Err("Task belongs to another session or project".into());
        }
        let state = t["state"].as_str().unwrap_or("").to_string();
        if action == "claim" && (owner || (reviewer && t["queued_revision"] == true)) {
            let claimed = scheduler::claim(&tx, root, &mut t)?;
            tx.commit()?;
            return Ok(json!({"task":public_task(t),"claimed":claimed}));
        }
        let next = match action {
            "queue_offline" if state == "QUEUED" && (owner || reviewer) => {
                t["error"] = json!("Bound session unavailable; no delivery attempted");
                "CLIENT_OFFLINE"
            }
            "status"
                if state == "DISPATCHED"
                    && now() - t["updated_at"].as_i64().unwrap_or_default() > 180000 =>
            {
                t["error"] =
                    json!("No dispatch receipt before deadline; check client before retrying");
                "DELIVERY_UNCERTAIN"
            }
            "status" => {
                return Ok(json!({"task":public_task(t)}));
            }
            "accepted"
                if owner
                    && (state == "DISPATCHED"
                        || (state == "DELIVERY_UNCERTAIN"
                            && t["executor"]["sessionId"].is_null()
                            && p["receipt"].is_object())) =>
            {
                t["receipt"] = p["receipt"].clone();
                t["executor"]["sessionId"] = json!(required(p, "session_id")?);
                t["started_at"] = json!(now());
                t["model_status"] = json!("SUBMITTED");
                "EXECUTING"
            }
            "native_end"
                if state == "CANCELLED"
                    && (owner || reviewer)
                    && p["state"] != "WAITING_APPROVAL" =>
            {
                t["write_reserved"] = json!(false);
                save(&tx, &mut t, "CANCELLED")?;
                "CANCELLED"
            }
            "confirmed_stop"
                if state == "CANCELLED"
                    && owner
                    && t["executor"]["sessionId"].is_string()
                    && t["executor"]["sessionId"] == p["session_id"] =>
            {
                t["write_reserved"] = json!(false);
                save(&tx, &mut t, "CANCELLED")?;
                "CANCELLED"
            }
            "native_end"
                if (owner || reviewer) && matches!(state.as_str(), "EXECUTING" | "REVISING") =>
            {
                t["error"] = p["error"].clone();
                t["interrupted_state"] = json!(state);
                match required(p, "state")? {
                    "WAITING_APPROVAL" => "WAITING_APPROVAL",
                    "FAILED" => "FAILED",
                    "QUOTA_EXHAUSTED" => "QUOTA_EXHAUSTED",
                    _ => "PAUSED",
                }
            }
            "fault"
                if (owner || executor || reviewer)
                    && (!matches!(state.as_str(), "COMPLETED" | "CANCELLED" | "FAILED")
                        || (state == "COMPLETED"
                            && t["review"] == false
                            && p["state"] == "DELIVERY_UNCERTAIN")) =>
            {
                t["error"] = p["error"].clone();
                match required(p, "state")? {
                    "DELIVERY_UNCERTAIN" => "DELIVERY_UNCERTAIN",
                    "WAITING_APPROVAL" => "WAITING_APPROVAL",
                    "QUOTA_EXHAUSTED" => "QUOTA_EXHAUSTED",
                    "CLIENT_OFFLINE" => "CLIENT_OFFLINE",
                    "PAUSED" => "PAUSED",
                    "FAILED" => "FAILED",
                    _ => return Err("Unknown failure".into()),
                }
            }
            "rebound"
                if (owner || reviewer)
                    && state == "REVISING"
                    && p["receipt"]["session_id"] == t["executor"]["sessionId"] =>
            {
                t["receipt"] = p["receipt"].clone();
                save(&tx, &mut t, "REVISING")?;
                "REVISING"
            }
            "result"
                if executor
                    && (matches!(state.as_str(), "EXECUTING" | "REVISING")
                        || (matches!(state.as_str(), "WAITING_APPROVAL" | "PAUSED")
                            && t["interrupted_state"].is_string()
                            && t["suspended_by"].is_null())) =>
            {
                for child in t["children"].as_array().into_iter().flatten() {
                    if load(&tx, child.as_str().ok_or("Invalid child ID")?)?["state"] != "COMPLETED"
                    {
                        return Err("Child handoff has not passed final acceptance".into());
                    }
                }
                let after = baseline::capture(Path::new(project), root)?;
                t["scoped_diff"] =
                    baseline::diff(Path::new(project), &t["baseline_snapshot"], &after)?;
                privacy::local(root, &mut t["scoped_diff"]);
                t["write_reserved"] = json!(false);
                t["submitted_snapshot"] = after;
                t["report"] = p["report"].clone();
                t["evidence"] = p["evidence"].clone();
                t["model_status"] = p["model_status"].clone();
                save(&tx, &mut t, "RESULT_RECEIVED")?;
                let changed_read = t["access"] == "read"
                    && t["scoped_diff"]["files"]
                        .as_array()
                        .is_some_and(|v| !v.is_empty());
                let stage = if changed_read {
                    t["error"] = json!(
                        "Workspace changed during read-only analysis; attribution requires review"
                    );
                    "PAUSED"
                } else if t["model_status"] == "MISMATCH" {
                    t["error"] = json!(
                        "Native execution evidence differs from the requested model or effort"
                    );
                    "FAILED"
                } else if t["model_status"] == "UNVERIFIED"
                    && (t["model_request"]["model"].is_string()
                        || t["model_request"]["effort"].is_string())
                {
                    t["error"] =
                        json!("The requested model or effort lacks native execution evidence");
                    "PAUSED"
                } else if t["review"] == false {
                    "COMPLETED"
                } else {
                    "RESULT_RECEIVED"
                };
                if t["wait_mode"] == "async"
                    || (t["review"] != false && !same(&t["reviewer"], &t["origin"]))
                {
                    t["after_wake"] = json!(stage);
                    t["wake_status"] = json!("PENDING");
                    "DELIVERY_UNCERTAIN"
                } else {
                    stage
                }
            }
            "wake_sent" if executor && t["wake_status"] == "PENDING" => {
                t["wake_status"] = json!("QUEUED");
                save(&tx, &mut t, &state)?;
                return {
                    tx.commit()?;
                    Ok(json!({"task":public_task(t)}))
                };
            }
            "final_delivery_uncertain" if reviewer && t["audit"].is_object() => {
                if t["final_state"].is_null() {
                    t["final_state"] = json!(state);
                }
                t["error"] = p["error"].clone();
                if state == "DELIVERY_UNCERTAIN" {
                    save(&tx, &mut t, &state)?;
                }
                "DELIVERY_UNCERTAIN"
            }
            "ack_final"
                if owner && state == "DELIVERY_UNCERTAIN" && t["final_state"].is_string() =>
            {
                match t["final_state"].as_str() {
                    Some("COMPLETED") => "COMPLETED",
                    Some("REVISION_REQUIRED") => "REVISION_REQUIRED",
                    _ => "PAUSED",
                }
            }
            "review_begin"
                if reviewer
                    && t["report"].is_object()
                    && t["final_state"].is_null()
                    && matches!(state.as_str(), "RESULT_RECEIVED" | "DELIVERY_UNCERTAIN") =>
            {
                t["wake_status"] = json!("RECEIVED");
                match t["after_wake"].as_str() {
                    Some("PAUSED") => "PAUSED",
                    Some("FAILED") => "FAILED",
                    Some("COMPLETED") => "COMPLETED",
                    _ => "REVIEWING",
                }
            }
            "review" if reviewer && state == "REVIEWING" => {
                t["audit"] = p["audit"].clone();
                let current = baseline::capture(Path::new(project), root)?;
                let outcome = if current != t["submitted_snapshot"] {
                    t["error"] =
                        json!("Workspace changed after submission; audit evidence is stale");
                    "PAUSED"
                } else if p["audit"]["passed"] == true {
                    "COMPLETED"
                } else {
                    "REVISION_REQUIRED"
                };
                if t["wait_mode"] == "async"
                    && !same(&t["origin"], &t["reviewer"])
                    && (outcome != "REVISION_REQUIRED"
                        || t["round"].as_u64() >= t["repair_limit"].as_u64())
                {
                    t["final_state"] = json!(outcome);
                    "DELIVERY_UNCERTAIN"
                } else {
                    outcome
                }
            }
            "revision" if (owner || reviewer) && state == "REVISION_REQUIRED" => {
                let n = t["round"].as_u64().unwrap_or(0);
                if n >= t["repair_limit"].as_u64().unwrap_or(0) {
                    return Err("No user-authorized repair round remains".into());
                }
                let round = json!({"round":n,"report":t["report"],"audit":t["audit"],"diff":t["scoped_diff"],"model":t["evidence"]});
                if !t["rounds"].is_array() {
                    t["rounds"] = json!([]);
                }
                t["rounds"].as_array_mut().unwrap().push(round);
                t["round"] = json!(n + 1);
                t["final_state"] = Value::Null;
                t["after_wake"] = Value::Null;
                t["wake_status"] = Value::Null;
                t["started_at"] = json!(now());
                t["revision"] = p["instructions"].clone();
                t["queued_revision"] = json!(true);
                save(&tx, &mut t, "QUEUED")?;
                scheduler::claim(&tx, root, &mut t)?;
                if t["state"] == "REVISING" {
                    "REVISING"
                } else {
                    "QUEUED"
                }
            }
            "cancel"
                if owner && !matches!(state.as_str(), "COMPLETED" | "FAILED" | "CANCELLED") =>
            {
                "CANCELLED"
            }
            _ => {
                return Err(
                    format!("Action {action} is unavailable in {state} for this session").into(),
                )
            }
        };
        if matches!(next, "COMPLETED" | "FAILED") {
            t["write_reserved"] = json!(false);
        }
        if next == "CANCELLED" && t["write_reserved"] == true {
            t["error"] =
                json!("Task cancelled; write reservation kept until the exact native turn stops");
        }
        if t["state"] != next {
            save(&tx, &mut t, next)?;
        }
        if matches!(next, "COMPLETED" | "CANCELLED" | "FAILED") && t["write_reserved"] != true {
            scheduler::settle_parent(&tx, &t)?;
        }
        t
    };
    store::record(&tx, &key, mid, &payload, &t)?;
    tx.commit()?;
    Ok(json!({"task":public_task(t),"duplicate":false}))
}
