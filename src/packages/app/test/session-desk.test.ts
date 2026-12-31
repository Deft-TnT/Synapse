import test from "node:test";
import assert from "node:assert/strict";
import type { Session, Snapshot } from "@agent-hud/protocol";
import {
  activity,
  contextPercent,
  deskRows,
  folderKey,
  matchRows,
  partition,
  tokenLabel,
} from "../src/synapse/session-desk.ts";
import {
  chains,
  lowestChoice,
  lightModels,
  localFolder,
  relayText,
  type Relay,
} from "../src/synapse/relay.ts";
import { status, tasks } from "../src/synapse/state.ts";
import {
  manualQuotas,
  preferAgyUsage,
  type Reading,
} from "../src/synapse/agy-usage.ts";
const start = "2026-12-31T12:00:00Z";
function row(
  id: string,
  facts: Record<string, unknown> = {},
  source = "codex",
  turn = id,
): Session {
  return {
    id,
    source,
    model: "model-A",
    title: "work " + id,
    updatedAt: start,
    cwd: "F:\\work\\one",
    state: "running",
    liveFacts: { turnId: turn, observedAt: start, ...facts },
  } as Session;
}
function fixture(sessions: Session[]) {
  return {
    providers: [
      { id: "codex", enabled: true },
      { id: "antigravity", enabled: true },
      { id: "claude", enabled: false },
    ],
    sessions,
  } as Snapshot;
}
test("inbox keeps parallel live turns, prioritizes native input, and omits disabled providers", () => {
  const waiting = row("b", {
    requests: [{ kind: "question" }, { kind: "permission" }],
  });
  const s = fixture([
    row("a"),
    waiting,
    waiting,
    row("a", {}, "codex", "turn2"),
    row("c", {}, "claude"),
    row("d", { outcome: "completed" }, "antigravity"),
  ]);
  assert.deepEqual(
    deskRows(s, "all").map((r) => r.id),
    ["b", "a", "a", "d"],
  );
  assert.equal(activity(waiting), "等待授权");
  assert.equal(status(s, "codex")[0], "waiting");
  assert.equal(tasks(s, "codex")[0], waiting);
  assert.equal(deskRows(s, "codex").length, 3);
  assert.equal(deskRows(s, "claude").length, 0);
});
test("history never shadows a live turn or limits the number of live rows", () => {
  const end = { outcome: "interrupted", requests: [{ kind: "plan" }] };
  const current = Array.from({ length: 21 }, (_, i) => row("live" + i));
  const recent = Array.from({ length: 34 }, (_, i) => row("old" + i, end));
  const archived = row("live1", end, "codex", "prior");
  const rows = deskRows(
    fixture([
      ...current,
      ...recent,
      archived,
      row("old2", end, "codex", "dup"),
    ]),
    "all",
  );
  assert.equal(activity(archived), "已中断");
  assert.equal(partition(rows, "all", 5).visible.length, 26);
  assert.deepEqual(partition(rows, "all", 5).counts, {
    all: 55,
    attention: 0,
    running: 21,
    recent: 34,
  });
  assert.equal(partition(rows, "running", 5).more, 0);
  assert.equal(partition(rows, "recent", 5).more, 29);
});
test("Windows project focus, model search and titles do not leak redacted tokens", () => {
  const a = row("alpha"),
    b = { ...row("beta"), cwd: "f:/WORK/one/" },
    c = { ...row("gamma"), cwd: "F:/other/one" };
  assert.equal(folderKey(a), folderKey(b));
  assert.equal(matchRows([a, b, c], folderKey(a), "").length, 2);
  assert.deepEqual(matchRows([a, b, c], "", "MODEL-A beta Codex"), [b]);
  assert.equal(
    matchRows([{ ...a, title: "api_key=secret987" }], "", "secret987").length,
    0,
  );
});
test("inbox reports native activity and measured context only", () => {
  assert.equal(
    activity(row("a", { activity: { openCall: { work: "edit" } } })),
    "编辑文件",
  );
  assert.equal(
    activity(row("a", { activity: { compactingSince: start } })),
    "压缩上下文",
  );
  assert.equal(contextPercent({ ...row("c"), contextFill: 0.812 }), 81);
  assert.equal(contextPercent({ ...row("c"), contextPercent: 71 }), 71);
  assert.equal(contextPercent({ ...row("c"), contextFill: 1.2 }), null);
  assert.equal(tokenLabel(18100), "18.1K");
  assert.equal(tokenLabel(0), null);
  assert.equal(tokenLabel(NaN), null);
});
test("read-only relay is explicit, stable on retry and has no prompt, credentials or session id", () => {
  const src: Relay = {
    source: "antigravity",
    session: "secret-source",
    path: "F:\\项目\\first",
  };
  const first = relayText(src, "请复核", "id-1");
  assert.ok(first);
  assert.equal(first, relayText(src, "请复核", "id-1"));
  assert.ok(!first.includes(src.session));
  const args = JSON.parse(first.slice(first.indexOf("{")));
  assert.equal(args.project_path, src.path);
  assert.deepEqual(
    [args.target, args.access, args.review, args.wait_mode, args.message_id],
    ["codex", "read", false, "await", "id-1"],
  );
  assert.ok(!args.continue_task_id);
  assert.equal(relayText(src, "Bearer test-123", "id-1"), "");
  assert.equal(relayText({ ...src, path: "project-label" }, "ok", "id-1"), "");
  for (const path of [
    "F:\\",
    "F:\\app\\..\\other",
    "\\\\host\\share",
    "D:\\one\ninject",
    "~/test",
    "C:\\api_key=secrets",
  ])
    assert.equal(localFolder(path), false);
  const choice = { model: "gemini-helium-low", effort: "low" };
  const next = relayText(
    { ...src, previous: "prev", source: "codex" },
    "续接",
    "id-2",
    choice,
  );
  const more = JSON.parse(next.slice(next.indexOf("{")));
  assert.equal(more.continue_task_id, "prev");
  assert.equal(more.target, "antigravity");
  assert.equal(more.model, choice.model);
  assert.equal(more.effort, "low");
});
test("continuation chains keep their ancestor when filters hide the original task", () => {
  const root = chains([
    { task_id: "c", continued_from_task_id: "b" },
    { task_id: "b", continued_from_task_id: "a" },
    { task_id: "d", parent_task_id: "c" },
    { task_id: "e" },
  ]);
  assert.equal(root.get("d"), "a");
  assert.equal(root.get("e"), "e");
});
test("lowest model is selected only from the advertised family and efforts", () => {
  const catalog = {
    models: [
      { id: "other", efforts: ["high"] },
      { id: "helium-low", efforts: ["low"] },
      { id: "helium-high", efforts: ["high"] },
      { id: "unknown" },
      { id: "gpt", efforts: ["high", "medium", "low"] },
    ],
    default: "gpt",
  };
  assert.equal(lowestChoice(catalog, "helium-high")?.model, "helium-low");
  assert.equal(lowestChoice(catalog)?.effort, "low");
  assert.equal(lowestChoice(catalog, "unknown"), undefined);
  assert.deepEqual(
    lightModels(catalog).map((m) => m.model),
    ["gpt", "helium-low"],
  );
});
test("agy manual quota pools stay separate and a later official callback takes priority", () => {
  const manual: Reading = {
    observedAt: start,
    buckets: [
      {
        id: "m",
        pool: "gemini",
        seconds: 604800,
        remaining: 98,
        resetAt: null,
      },
      { id: "x", pool: "3p", seconds: 18000, remaining: 50, resetAt: null },
      { id: "n", pool: "gemini", seconds: 18000, remaining: 0, resetAt: null },
    ],
  };
  const q = manualQuotas(manual, "gemini");
  assert.deepEqual(
    q.map((v) => v.usedPercent),
    [100, 2],
  );
  assert.equal(manualQuotas(manual, "3p")[0].usedPercent, 50);
  assert.ok(preferAgyUsage(manual, []));
  assert.equal(
    preferAgyUsage(manual, [{ ...q[0], observedAt: "2026-12-31T12:00:01Z" }]),
    false,
  );
});
