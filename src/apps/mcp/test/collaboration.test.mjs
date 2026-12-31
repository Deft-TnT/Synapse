import { handoffDefaults } from "../src/handoff-model.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { bind, returnMode, selectModel, waitSegment } from "../src/binding.ts";
import {
  cliArguments,
  codexEvidence,
  checkEvidence,
  conversation,
} from "../src/native-clients.ts";
import { claudeEvidence } from "../src/claude-evidence.ts";
import { dispatch } from "../src/dispatch.ts";
test("Claude evidence excludes old, synthetic and foreign-session output; explicit effort needs native evidence", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "synapse-claude-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const proj = join(root, "project");
  await mkdir(proj);
  const id = "ab804476-fd5a-41b2-90fb-473a79a17ad3";
  const task = {
    executor: { sessionId: id },
    project: proj,
    started_at: Date.now(),
  };
  const base = {
    type: "assistant",
    sessionId: id,
    cwd: proj,
    timestamp: new Date(task.started_at).toISOString(),
    message: { model: "claude-sonnet-test" },
  };
  const file = join(proj, id + ".jsonl");
  const rows = [
    { ...base, timestamp: new Date(task.started_at - 20).toISOString() },
    { ...base, sessionId: "foreign" },
    { ...base, isApiErrorMessage: true },
  ];
  await writeFile(file, rows.map((v) => JSON.stringify(v)).join("\n") + "\n");
  assert.deepEqual(await claudeEvidence(task, root), {});
  await writeFile(file, JSON.stringify(base) + "\n");
  const actual = await claudeEvidence(task, root);
  assert.equal(
    checkEvidence(
      { model: "sonnet", effort: "high" },
      actual,
      "claude-sonnet-test",
    ),
    "UNVERIFIED",
  );
  assert.equal(
    checkEvidence({ model: "sonnet" }, actual, "claude-sonnet-test"),
    "VERIFIED",
  );
  assert.equal(
    checkEvidence({ model: "opus" }, actual, "claude-sonnet-test"),
    "MISMATCH",
  );
});
test("documented Antigravity service receives the model and initial prompt in the create call", async () => {
  const calls = [];
  const native = {
    serviceProject: () => "confirmed-project",
    conversation: async (method, p) => {
      calls.push([method, p]);
      return { conversation: { id: "official" } };
    },
  };
  const receipt = await dispatch(
    "antigravity",
    process.cwd(),
    "first prompt",
    "subject",
    "task",
    { model: "pro" },
    "service",
    () => assert.fail("unexpected HUD path"),
    () => {},
    native,
  );
  assert.equal(receipt.session_id, "official");
  assert.equal(calls[0][0], "CreateConversation");
  assert.equal(calls[0][1].projectId, "confirmed-project");
  assert.equal(calls[0][1].model, "pro");
  assert.deepEqual(calls[0][1].prompt, [{ text: "first prompt" }]);
  assert.throws(() =>
    selectModel(
      { models: [{ id: "pro" }] },
      { model: "pro", effort: "high" },
      {},
    ),
  );
});
test(
  "a blocked status read releases the MCP call before its own I/O timeout",
  { timeout: 1000 },
  async () => {
    const v = await waitSegment("same-task", () => new Promise(() => {}), 18);
    assert.equal(v.status, "RUNNING");
    assert.equal(v.task_id, "same-task");
  },
);
const clients = ["codex", "claude", "deepseek", "antigravity"];
for (const from of clients)
  for (const to of clients)
    if (from !== to)
      test("mock dispatch and return " + from + " → " + to, async () => {
        const choice = { model: "model-1", effort: "high" },
          calls = [];
        const native = {
          async codexStart(_p, _t, selection) {
            calls.push("codex");
            assert.deepEqual(selection, choice);
            return { session_id: "exact" };
          },
          async cliStart(id, _p, _t, selection) {
            calls.push(id);
            assert.deepEqual(selection, choice);
            return { session_id: "exact" };
          },
          async conversation() {
            assert.fail("unexpected service route");
          },
        };
        const host = async (name, args) => {
          calls.push("deepseek");
          assert.equal(name, "synapse_start_deepseek");
          assert.deepEqual(args, { task_id: "task-id" });
          return { delivered: true, sessionId: "deepseek:exact" };
        };
        const result = await dispatch(
          to,
          tmpdir(),
          "task",
          "title",
          "task-id",
          choice,
          "cli",
          host,
          () => {},
          native,
        );
        assert.equal(result.session_id, "exact");
        assert.deepEqual(calls, [to]);
        const wake = ["claude", "deepseek"].includes(from);
        assert.equal(returnMode("auto", wake), wake ? "async" : "await");
        assert.equal(returnMode("await", wake), "await");
      });
test("segmented waiting resumes on the same ID; asynchronous mode requires a live wake route", async () => {
  assert.throws(() => returnMode("async", false), /unavailable/);
  const running = await waitSegment(
    "t",
    async () => ({ state: "EXECUTING" }),
    5,
    1,
  );
  assert.deepEqual(running, {
    status: "RUNNING",
    task_id: "t",
    action_required: "call await_task_result",
  });
  const report = {
    state: "REVIEWING",
    report: { work: "done" },
    scoped_diff: { files: ["x"] },
  };
  assert.deepEqual(
    (await waitSegment(running.task_id, async () => report)).task,
    report,
  );
  assert.equal(
    (await waitSegment("t", async () => ({ state: "DELIVERY_UNCERTAIN" })))
      .status,
    "DELIVERY_UNCERTAIN",
  );
});
test("client, project and timestamp bind an exact session; parallel sessions require confirmation", async () => {
  const path = tmpdir(),
    roots = [pathToFileURL(path).href],
    time = Date.now();
  const row = (id) => ({
    id,
    client: "codex",
    project: path,
    updatedAt: new Date(time).toISOString(),
  });
  const rows = [
    row("a"),
    row("b"),
    { ...row("old"), updatedAt: "2020-01-01" },
    { ...row("elsewhere"), project: process.execPath },
  ];
  assert.deepEqual(
    bind("codex", roots, path, rows, null).candidates.map((x) => x.sessionId),
    ["a", "b"],
  );
  assert.equal(
    bind("codex", roots, path, rows, null, "a").actor.sessionId,
    "a",
  );
  assert.equal(
    bind("codex", roots, path, rows, { client: "codex", sessionId: "b" }).actor
      .sessionId,
    "b",
  );
  assert.throws(
    () =>
      bind("codex", roots, path, rows, { client: "claude", sessionId: "a" }),
    /disagrees/,
  );
  assert.equal(
    bind("codex", roots, path, rows, { client: "codex", sessionId: "old" })
      .actor,
    undefined,
  );
});
test("model/effort cannot silently fall back; Claude resume preserves model and effort", () => {
  const c = { models: [{ id: "exact", efforts: ["high"] }] };
  assert.throws(() => selectModel(c, { model: "absent" }, {}));
  assert.throws(() => selectModel(c, { model: "exact", effort: "low" }, {}));
  assert.deepEqual(
    selectModel(c, { model: "default" }, { model: "exact", effort: "high" }),
    { model: "exact", effort: "high" },
  );
  assert.deepEqual(
    selectModel({ ...c, default: "exact" }, { effort: "high" }, {}),
    { model: "exact", effort: "high" },
  );
  const selection = { model: "exact", effort: "high" };
  assert.deepEqual(cliArguments("claude", selection, "original", true), [
    "-p",
    "--verbose",
    "--output-format",
    "stream-json",
    "--resume",
    "original",
    "--model",
    "exact",
    "--effort",
    "high",
  ]);
  assert.equal(checkEvidence(selection, {}), "UNVERIFIED");
  assert.equal(checkEvidence(selection, { model: "exact" }), "UNVERIFIED");
  assert.equal(
    checkEvidence(selection, { model: "other", effort: "high" }),
    "MISMATCH",
  );
});
test("only a matching rollout session and executed turn verifies Codex; authorized service never follows remote URLs", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "synapse-rollout-"));
  const saved = process.env.CODEX_HOME;
  t.after(async () => {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.CODEX_HOME = dir;
  await mkdir(join(dir, "sessions"));
  const rollout = join(dir, "sessions", "a.jsonl");
  const rows = [
    { type: "session_meta", payload: { id: "s" } },
    {
      type: "turn_context",
      payload: { turn_id: "t", model: "m", effort: "high" },
    },
  ];
  const put = () =>
    writeFile(rollout, rows.map((r) => JSON.stringify(r)).join("\n"));
  await put();
  const receipt = { session_id: "s", turn_id: "t", rollout };
  assert.deepEqual(await codexEvidence(receipt, dir), {});
  rows.push({
    type: "response_item",
    payload: { role: "assistant", type: "message" },
  });
  await put();
  assert.equal(
    checkEvidence(
      { model: "m", effort: "high" },
      await codexEvidence(receipt, dir),
    ),
    "VERIFIED",
  );
  assert.deepEqual(
    await codexEvidence({ ...receipt, turn_id: "different" }, dir),
    {},
  );
  const original = process.env.ANTIGRAVITY_LS_ADDRESS;
  process.env.ANTIGRAVITY_LS_ADDRESS = "other.invalid:80";
  try {
    await assert.rejects(
      conversation("GetConversation", { conversationId: "s" }),
      /unavailable/,
    );
  } finally {
    if (original === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
    else process.env.ANTIGRAVITY_LS_ADDRESS = original;
  }
});

test("dispatch resumes the exact native sessions for all four clients", async () => {
  for (const target of ["codex", "claude", "deepseek", "antigravity"]) {
    const calls = [];
    const native = {
      codexStart: async (...args) => {
        calls.push(args[3]);
        return { session_id: args[3] };
      },
      cliStart: async (...args) => {
        calls.push(args[4]);
        assert.deepEqual(args[3], { model: "previous", effort: "high" });
        return { session_id: args[4] };
      },
    };
    const receipt = await dispatch(
      target,
      "fixture",
      "next iteration",
      "next",
      "new-task",
      { model: "previous", effort: "high" },
      "",
      async (name, args) => {
        assert.equal(name, "synapse_start_deepseek");
        assert.equal(args.task_id, "new-task");
        calls.push("native-old");
        return { delivered: true, sessionId: "deepseek:native-old" };
      },
      () => {},
      native,
      false,
      "native-old",
    );
    assert.equal(receipt.session_id, "native-old");
    assert.deepEqual(calls, ["native-old"]);
  }
});

test("resume precedence applies current defaults and never carries an old effort to a different model", () => {
  const previous = { model: "old", effort: "xhigh" };
  const current = { model: "new", effort: "low" };
  assert.deepEqual(handoffDefaults({}, current, previous), current);
  assert.deepEqual(
    handoffDefaults({ model: "default" }, current, previous),
    current,
  );
  assert.deepEqual(
    handoffDefaults({ model: "explicit", effort: "medium" }, current, previous),
    { model: "explicit", effort: "medium" },
  );
  assert.deepEqual(handoffDefaults({ model: "new" }, {}, previous), {
    model: "new",
    effort: null,
  });
  assert.deepEqual(handoffDefaults({}, { model: "new" }, previous), {
    model: "new",
    effort: null,
  });
  assert.deepEqual(handoffDefaults({}, {}, previous), previous);
  assert.deepEqual(
    handoffDefaults({ effort: "low" }, {}, { model: null, effort: "high" }),
    { model: null, effort: "low" },
  );
});
