use rusqlite::{params, Connection};
use serde_json::json;
use synapse_collaboration::{activity, rows, Result};

#[test]
fn changes_survive_restart_without_replaying_old_notifications() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path();
    assert_eq!(activity(root, 0, 0, None)?.latest, 0);
    rows(root)?;
    let db = Connection::open(root.join("collaboration.sqlite"))?;
    let body = json!({"task_id":"one","title":"test","state":"WAITING_APPROVAL","report":{"work":"private data"}});
    db.execute(
        "INSERT INTO tasks(id,body) VALUES('one',?1)",
        [body.to_string()],
    )?;
    db.execute_batch("INSERT INTO events(task,state,at) VALUES ('one','DISPATCHED',1),('one','EXECUTING',2),('one','WAITING_APPROVAL',3)")?;
    let feed = activity(root, 0, 0, None)?;
    assert_eq!(feed.counts, Some(json!({"WAITING_APPROVAL":1})));
    assert_eq!(feed.events.len(), 1);
    assert_eq!(feed.events[0]["state"], "WAITING_APPROVAL");
    assert!(!feed.events[0].to_string().contains("private data"));
    let unchanged = activity(root, 0, feed.cursor, Some(feed.latest))?;
    assert!(unchanged.events.is_empty() && unchanged.counts.is_none());
    let restarted = activity(root, 4, 0, None)?;
    assert_eq!(restarted.counts, feed.counts);
    assert!(restarted.events.is_empty());
    db.execute(
        "INSERT INTO events(task,state,at) VALUES('one','EXECUTING',4)",
        [],
    )?;
    let resolved = activity(root, 4, restarted.cursor, Some(restarted.latest))?;
    assert_eq!(resolved.counts, Some(json!({"EXECUTING":1})));
    assert!(resolved.events.is_empty());
    assert!(resolved.cursor > restarted.cursor);
    let late = activity(root, 0, 0, None)?;
    assert!(late.events.is_empty(), "approval is already resolved");
    assert_eq!(late.cursor, resolved.cursor);
    db.execute_batch("INSERT INTO events(task,state,at) VALUES ('one','RESULT_RECEIVED',5),('one','REVISION_REQUIRED',6),('one','REVISING',7),('one','COMPLETED',8)")?;
    let end = activity(root, 0, late.cursor, Some(late.latest))?;
    assert_eq!(end.counts, Some(json!({"COMPLETED":1})));
    assert_eq!(end.events.len(), 2);
    assert_eq!(end.events[0]["state"], "RESULT_RECEIVED");
    assert_eq!(end.events[1]["state"], "COMPLETED");
    Ok(())
}

#[test]
fn high_water_mark_does_not_skip_a_second_page() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path();
    rows(root)?;
    let mut db = Connection::open(root.join("collaboration.sqlite"))?;
    let tx = db.transaction()?;
    for id in 0..67 {
        let body = json!({"task_id":id.to_string(),"state":"COMPLETED"});
        tx.execute(
            "INSERT INTO tasks(id,body) VALUES(?,?)",
            params![id, body.to_string()],
        )?;
        tx.execute(
            "INSERT INTO events(task,state,at) VALUES(?,'COMPLETED',20)",
            [id],
        )?;
    }
    tx.commit()?;
    let page = activity(root, 0, 0, None)?;
    assert_eq!(page.events.len(), 64);
    assert_eq!(page.latest, 67);
    let tail = activity(root, 0, page.cursor, Some(page.latest))?;
    assert_eq!(tail.events.len(), 3);
    assert_eq!(tail.cursor, page.latest);
    assert!(tail.counts.is_none());
    Ok(())
}
