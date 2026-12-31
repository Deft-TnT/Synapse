use super::{Result, AGENTS};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
pub(super) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
pub(super) fn required<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|x| !x.trim().is_empty())
        .ok_or_else(|| format!("Missing {k}").into())
}
pub(super) fn authenticate<'a>(root: &Path, request: &'a Value) -> Result<&'a str> {
    let agent = required(request, "agent")?;
    if !AGENTS.contains(&agent)
        || !super::install::verified(root, agent, required(request, "token")?)?
    {
        return Err("Invalid Synapse client credentials".into());
    }
    Ok(agent)
}

pub(super) fn db(root: &Path) -> Result<Connection> {
    agent_hud_platform::private_directory(root)?;
    let c = Connection::open(root.join("collaboration.sqlite"))?;
    c.busy_timeout(Duration::from_secs(10))?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(actor TEXT, mid TEXT, payload TEXT, task TEXT, PRIMARY KEY(actor,mid));
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, task TEXT, state TEXT, at INTEGER);
    CREATE INDEX IF NOT EXISTS events_task_seq ON events(task,seq);
    CREATE TABLE IF NOT EXISTS prefs(agent TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS connections(agent TEXT PRIMARY KEY, seen INTEGER);")?;
    Ok(c)
}
pub(super) fn load(c: &Connection, id: &str) -> Result<Value> {
    Ok(serde_json::from_str(&c.query_row(
        "SELECT body FROM tasks WHERE id=?",
        [id],
        |r| r.get::<_, String>(0),
    )?)?)
}
pub(super) fn save(c: &Connection, t: &mut Value, state: &str) -> Result<()> {
    t["state"] = json!(state);
    t["updated_at"] = json!(now());
    if matches!(state, "COMPLETED" | "FAILED" | "CANCELLED") {
        t["finished_at"] = t["updated_at"].clone();
    }
    let id = required(t, "task_id")?;
    c.execute(
        "INSERT INTO tasks VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
        params![id, t.to_string()],
    )?;
    c.execute(
        "INSERT INTO events(task,state,at) VALUES(?,?,?)",
        params![id, state, now()],
    )?;
    Ok(())
}
pub fn auto_open_session(root: &Path, preference: Option<bool>) -> Result<bool> {
    auto_open_preference(&db(root)?, preference)
}

pub(super) fn auto_open_preference(c: &Connection, preference: Option<bool>) -> Result<bool> {
    if let Some(enabled) = preference {
        c.execute(
            "INSERT INTO prefs VALUES('_global',?1) ON CONFLICT(agent) DO UPDATE SET
             body=json_set(prefs.body,'$.auto_open_session',json_extract(excluded.body,'$.auto_open_session'))",
            [json!({"auto_open_session":enabled}).to_string()],
        )?;
        return Ok(enabled);
    }
    let enabled = c
        .query_row(
            "SELECT json_extract(body,'$.auto_open_session') FROM prefs WHERE agent='_global'",
            [],
            |r| r.get::<_, Option<bool>>(0),
        )
        .optional()?
        .flatten()
        .unwrap_or(false);
    Ok(enabled)
}

pub fn settings(root: &Path, agent: &str, body: Option<&Value>) -> Result<Value> {
    if !AGENTS.contains(&agent) {
        return Err("Unknown agent".into());
    }
    let c = db(root)?;
    if let Some(b) = body {
        if b["repair_limit"].as_u64().unwrap_or(0) > 3 {
            return Err("At most three explicitly authorized repairs".into());
        }
        c.execute(
            "INSERT OR REPLACE INTO prefs VALUES(?,?)",
            params![agent, b.to_string()],
        )?;
    }
    read_settings(&c, agent)
}
pub(super) fn read_settings(c: &Connection, agent: &str) -> Result<Value> {
    let s: Option<String> = c
        .query_row("SELECT body FROM prefs WHERE agent=?", [agent], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(s.map(|s| serde_json::from_str(&s))
        .transpose()?
        .unwrap_or(json!({"model":null,"effort":null,"repair_limit":0})))
}
pub(super) fn public_task(mut t: Value) -> Value {
    if t["route"] != "visible" && matches!(t["state"].as_str(), Some("DISPATCHED" | "REVISING")) {
        t["dispatch_prompt"] = json!(super::scheduler::prompt(&t, t["state"] == "REVISING"));
    }
    if let Some(obj) = t.as_object_mut() {
        obj.remove("baseline_snapshot");
        obj.remove("submitted_snapshot");
    }
    super::privacy::clean(&mut t);
    t
}
pub fn rows(root: &Path) -> Result<Vec<Value>> {
    let c = db(root)?;
    super::visible::expire_pending(&c)?;
    let mut q = c.prepare("SELECT json_set(json_remove(body,'$.baseline_snapshot','$.submitted_snapshot'),'$.event_seq',(SELECT MAX(seq) FROM events e WHERE e.task=t.id)) FROM tasks t WHERE json_extract(body,'$.archived_at') IS NULL ORDER BY rowid DESC")?;
    let raw = q
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(raw
        .iter()
        .map(|s| serde_json::from_str(s).map(public_task))
        .collect::<serde_json::Result<_>>()?)
}
pub fn archive_completed(root: &Path) -> Result<usize> {
    Ok(db(root)?.execute(
        "UPDATE tasks SET body=json_set(body,'$.archived_at',?1) WHERE
        json_extract(body,'$.state')='COMPLETED' AND json_extract(body,'$.archived_at') IS NULL",
        [now()],
    )?)
}

pub fn events(root: &Path, since: u64, cursor: i64) -> Result<Vec<Value>> {
    Ok(activity(root, since, cursor, None)?.events)
}

#[derive(Default)]
pub struct Activity {
    pub latest: i64,
    pub counts: Option<Value>,
    pub cursor: i64,
    pub events: Vec<Value>,
}

/// Read counts and notices from one SQLite snapshot. Counts contain only
/// the current state of each task, never a report, credential, or diff.
pub fn activity(root: &Path, since: u64, cursor: i64, known: Option<i64>) -> Result<Activity> {
    let file = root.join("collaboration.sqlite");
    if !file.is_file() {
        return Ok(Activity::default());
    }
    agent_hud_platform::private_directory(root)?;
    let c = Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    c.busy_timeout(std::time::Duration::from_millis(75))?;
    let read = c.unchecked_transaction()?;
    let latest: i64 =
        read.query_row("SELECT COALESCE(MAX(seq),0) FROM events", [], |r| r.get(0))?;
    let counts = if known != Some(latest) {
        let mut stmt = read.prepare(
            "SELECT e.state,COUNT(*) FROM events e
             JOIN (SELECT MAX(seq) AS last FROM events GROUP BY task) recent ON e.seq=recent.last
             GROUP BY e.state",
        )?;
        let entries = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
            .collect::<rusqlite::Result<std::collections::BTreeMap<_, _>>>()?;
        Some(json!(entries))
    } else {
        None
    };
    if cursor >= latest && known == Some(latest) {
        return Ok(Activity {
            latest,
            counts,
            cursor,
            events: vec![],
        });
    }
    // Keep completion milestones, but skip requests for action already resolved
    // between two observer ticks. Do this before pagination, not after.
    let mut q=read.prepare(
        "SELECT e.seq,e.state,e.at,t.body FROM events e JOIN tasks t ON e.task=t.id
         WHERE e.seq>? AND e.at>=? AND
           (e.state IN ('COMPLETED','FAILED') OR
             (e.state='RESULT_RECEIVED' AND json_extract(t.body,'$.origin.client') IS NOT 'synapse') OR
             (e.state IN ('DELIVERY_UNCERTAIN','PAUSED','QUOTA_EXHAUSTED','CLIENT_OFFLINE',
                          'WAITING_APPROVAL','AWAITING_RECEIVER','REVISION_REQUIRED')
              AND NOT EXISTS (SELECT 1 FROM events newer WHERE newer.task=e.task AND newer.seq>e.seq)))
         ORDER BY e.seq LIMIT 64",
    )?;
    let mut rows = q.query(params![cursor, since as i64])?;
    let mut events = vec![];
    while let Some(r) = rows.next()? {
        let t: Value = serde_json::from_str(&r.get::<_, String>(3)?)?;
        events.push(json!({"seq":r.get::<_,i64>(0)?,"state":r.get::<_,String>(1)?,"at":r.get::<_,i64>(2)?,"task_id":t["task_id"],"executor":t["executor"],"title":t["title"],"project":t["project"],"started_at":t["started_at"]}));
    }
    // A full page may have more notices behind it. In all other cases the
    // high-water mark includes non-notifying transitions such as EXECUTING.
    let next = if events.len() == 64 {
        events[63]["seq"].as_i64().unwrap_or(cursor)
    } else {
        latest
    };
    Ok(Activity {
        latest,
        counts,
        cursor: next,
        events,
    })
}
pub fn seen(root: &Path, agent: &str) -> Result<Option<i64>> {
    Ok(db(root)?
        .query_row("SELECT seen FROM connections WHERE agent=?", [agent], |r| {
            r.get(0)
        })
        .optional()?)
}
pub(super) fn reconnect(c: &Connection, agent: &str) -> Result<Value> {
    super::visible::expire_pending(c)?;
    c.execute(
        "INSERT OR REPLACE INTO connections VALUES(?,?)",
        params![agent, now()],
    )?;
    let mut queued = Vec::new();
    let mut stmt =
        c.prepare("SELECT body FROM tasks WHERE json_extract(body,'$.state')='QUEUED'")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let t: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
        let field = if t["queued_revision"] == true {
            "reviewer"
        } else {
            "origin"
        };
        if t[field]["client"] == agent {
            queued.push(json!({"id":t["task_id"],"actor":t[field]}));
        }
    }
    Ok(json!({"connected":true,"queued":queued}))
}
pub(super) fn same(a: &Value, b: &Value) -> bool {
    ["client", "sessionId", "project"]
        .iter()
        .all(|k| a[*k] == b[*k])
}
pub(super) fn replay(
    tx: &Connection,
    key: &str,
    mid: &str,
    action: &str,
    p: &Value,
) -> Result<(String, Option<Value>)> {
    let fingerprint = |mut args: Value| {
        if let Some(obj) = args.as_object_mut() {
            for key in [
                "evidence",
                "model_status",
                "selection",
                "confirmed_session",
                "project_path",
                "caller_session_id",
                "binding_token",
            ] {
                obj.remove(key);
            }
            if let Some(reviewer) = obj.get_mut("bound_reviewer").and_then(Value::as_object_mut) {
                reviewer.remove("binding");
            }
        }
        args
    };
    let payload = json!([action, fingerprint(p.clone())]).to_string();
    if !mid.is_empty() {
        if let Some((old, id)) = tx
            .query_row(
                "SELECT payload,task FROM messages WHERE actor=? AND mid=?",
                params![key, mid],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?
        {
            let previous: Value = serde_json::from_str(&old)?;
            if previous[0] != action || fingerprint(previous[1].clone()) != fingerprint(p.clone()) {
                return Err("Message ID reused with different arguments".into());
            }
            return Ok((
                payload,
                Some(json!({"task":public_task(load(tx,&id)?),"duplicate":true})),
            ));
        }
    }

    Ok((payload, None))
}
pub(super) fn record(c: &Connection, key: &str, mid: &str, payload: &str, t: &Value) -> Result<()> {
    if !mid.is_empty() {
        c.execute(
            "INSERT INTO messages VALUES(?,?,?,?)",
            params![key, mid, payload, required(t, "task_id")?],
        )?;
    }

    Ok(())
}
