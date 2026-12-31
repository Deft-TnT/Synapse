import { sessionTitle } from "../src/synapse/privacy.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  savedAnswer,
  projects,
  folderKey,
  choices,
  awayRows,
  nextCursor,
  localMatches,
  proof,
  reportReady,
  tally,
  recentUsage,
} from "../src/synapse/workbench-state.ts";
import type { Receipt } from "../src/synapse/task-feed.ts";
import type { Snapshot } from "@agent-hud/protocol";

function item(id: string, seq = 1): Receipt {
  return {
    id,
    chain: id,
    state: "COMPLETED",
    pass: 1,
    project: "F:\\work\\项目",
    at: 200,
    from: { client: "synapse", sessionId: "local-workbench" },
    to: { client: "codex", sessionId: "worker", title: "两个项目" },
    task: {
      model_status: "VERIFIED",
      model_request: null,
      event_seq: seq,
      receipt: { session_id: "worker", turn_id: "turn" },
      report: { work: "核对完成", risks: ["偏移量"] },
      evidence: {
        turn_id: "turn",
        usage: { input: 900, output: 5, cached: 875 },
      },
      handoff_chars: 25,
    },
  };
}
test("workspace grouping accepts enabled agents, local absolute folders and aliases only", () => {
  const snap = {
    providers: [
      { id: "deepseek", enabled: true },
      { id: "codex", enabled: false },
    ],
    sessions: [
      { source: "deepseek", cwd: "F:/work/项目/" },
      { source: "deepseek", cwd: "relative", project: "D:/another" },
      { source: "codex", cwd: "D:/off" },
    ],
  } as unknown as Snapshot;
  assert.equal(folderKey("C:/one"), folderKey("c:\\one\\"));
  assert.equal(folderKey("C:/one/../two"), "");
  assert.deepEqual(projects([item("1")], snap), [
    "F:\\work\\项目",
    "D:/another",
  ]);
});
test("workbench never falls through to an unlisted or high thinking level", () => {
  for (const agent of ["codex", "deepseek", "antigravity"] as const) {
    assert.deepEqual(
      choices(agent, {
        models: [
          { id: "high", efforts: ["high"] },
          { id: "unknown" },
          { id: "light", efforts: ["high", "low"] },
        ],
      }),
      [{ model: "light", effort: "low" }],
    );
  }
  assert.deepEqual(
    choices("deepseek", { models: [{ id: "flash", efforts: ["off", "low"] }] }),
    [{ model: "flash", effort: "off" }],
  );
});
test("away view keeps unresolved issues, not read completions, including ties in timestamps", () => {
  const a = item("old"),
    b = item("blocked", 2),
    c = item("new", 3);
  b.state = "DELIVERY_UNCERTAIN";
  const seen = nextCursor([a, b], { at: 0, seq: 0 });
  assert.deepEqual(
    awayRows([c, a, b], seen).map((r) => r.id),
    ["blocked", "new"],
  );
  assert.deepEqual(localMatches([a], " 偏移量 "), [a]);
  assert.deepEqual(localMatches([a], "不存在"), []);
});
test("saved local answers cannot be confused with a remote wake acknowledgement", () => {
  const r = item("a");
  r.from.client = "antigravity";
  assert.deepEqual(
    proof(r).map((v) => v.ok),
    [true, true, false],
  );
  r.task!.wake_status = "QUEUED";
  assert.equal(proof(r)[2].ok, false);
  r.task!.wake_status = "RECEIVED";
  assert.equal(proof(r)[2].ok, true);
  r.to.sessionId = "another";
  assert.equal(reportReady(r), false);
  assert.equal(tally([r]).known, 0);
});
test("task usage counts each exact turn once including cache, upgrades missing data, excludes old or invalid readings", () => {
  const a = item("a"),
    duplicate = item("b"),
    other = item("c"),
    earlier = item("d");
  duplicate.task!.evidence!.usage = undefined;
  other.task!.receipt!.turn_id = "wrong";
  earlier.task!.created_at = 100;
  a.at = Date.now();
  const x = tally([duplicate, a, other]);
  assert.deepEqual(
    [x.known, x.total, x.cached, x.overhead, x.lines.length],
    [1, 905, 875, 50, 2],
  );
  assert.equal(recentUsage([earlier, a, other]).total, 905);
  a.task!.evidence!.usage!.cached = 1200;
  assert.equal(tally([a]).known, 0);
  a.task!.body_sent = false;
  assert.equal(recentUsage([a]).direct, 0);
});

test("repeated direct questions offer verified answers only within the exact project and target", () => {
  const a = item("answer");
  a.task!.task = "What is Value?";
  const found = (project: string, target: "codex" | "antigravity", q: string) =>
    savedAnswer([a], project, target, q);
  assert.equal(found("f:/work/项目/", "codex", "What is Value? "), a);
  assert.equal(found("f:/work/else", "codex", "What is Value?"), undefined);
  assert.equal(
    found("f:/work/项目", "antigravity", "What is Value?"),
    undefined,
  );
  assert.equal(found("f:/work/项目", "codex", "What is value?"), undefined);
  a.state = "QUEUED";
  assert.equal(found("f:/work/项目", "codex", "What is Value?"), undefined);
});

test("desktop labels keep the question and exclude dispatch boilerplate, task IDs and credentials", () => {
  assert.equal(
    sessionTitle("只读，勿修改或委派。直接简答，勿调用 Synapse。\n检查项目"),
    "检查项目",
  );
  assert.equal(
    sessionTitle("只读，不改文件或委派，直接简答，无需调用协作工具。 查日志"),
    "查日志",
  );
  assert.equal(
    sessionTitle("Synapse Task aaaaaaaa-bbbb-4ccc-8ddd-000000000001\n检查输出"),
    "检查输出",
  );
  assert.equal(sessionTitle("Synapse Task 列表"), "Synapse Task 列表");
  assert.equal(sessionTitle("联调 token=sample"), "联调 [REDACTED]");
  assert.equal(sessionTitle(undefined), "");
});
