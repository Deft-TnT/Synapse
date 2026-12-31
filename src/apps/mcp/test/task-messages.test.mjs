import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { submission, taskReply, wakeResult } from "../src/task-messages.ts";
import { schemas } from "../src/task-schemas.ts";

const task_id = randomUUID();
const short = { task_id, report: { work: "57" } };
const full = {
  ...short,
  message_id: "explicit",
  report: {
    ...short.report,
    files: [],
    tests: [],
    issues: [],
    deviations: [],
    risks: [],
  },
};
const task = {
  task_id,
  state: "COMPLETED",
  access: "read",
  review: false,
  round: 0,
  task: "32+25",
  title: "验证",
  project: "workdir",
  model_status: "VERIFIED",
  executor: { client: "codex", sessionId: randomUUID(), project: "workdir" },
  report: full.report,
  scoped_diff: { files: [], kind: "sha256" },
  evidence: { model: "test-model", effort: "low", source: "trace" },
  receipt: {
    route: "thread",
    project_id: randomUUID(),
    command: "x".repeat(4096),
  },
};
const data = {
  task,
  status: "COMPLETED",
  task_id,
  binding_token: randomUUID(),
};

test("only unreviewed read-only work can elide empty fields and the retry key", () => {
  const parsed = schemas.submit_result.parse(short);
  const expanded = submission(task, parsed);
  assert.deepEqual(expanded, {
    ...full,
    message_id: "result-" + task_id + "-0",
  });
  assert.deepEqual(submission(task, parsed), expanded);
  assert.deepEqual(submission(task, full), full);
  assert.deepEqual(parsed, short);
  assert.throws(
    () => submission({ ...task, task_id: randomUUID() }, short),
    /编号/,
  );
  for (const variant of [
    { review: true },
    { access: "write" },
    { review: undefined },
    { round: 1 },
  ]) {
    const dev = { ...task, ...variant };
    assert.throws(() => submission(dev, short), /message_id/);
    assert.throws(() => submission(dev, { ...short, message_id: "x" }), /完整/);
    assert.throws(
      () => submission(dev, { ...full, message_id: undefined }),
      /message_id/,
    );
    assert.deepEqual(submission(dev, full), full);
  }
  for (const report of [
    {},
    { work: " " },
    { work: "ok", issues: "none" },
    { work: "ok", tests: [{ command: "ok" }] },
  ])
    assert.equal(
      schemas.submit_result.safeParse({ task_id, report }).success,
      false,
    );
});

test("executor acknowledgement is small and never echoes the report, diff, project or launcher data", () => {
  const ack = taskReply("submit_result", { ...data, duplicate: true });
  assert.deepEqual(ack, {
    duplicate: true,
    task: { task_id, state: "COMPLETED", model_status: "VERIFIED" },
  });
  assert.ok(JSON.stringify(ack).length < 156);
  for (const state of [
    "FAILED",
    "PAUSED",
    "DELIVERY_UNCERTAIN",
    "RESULT_RECEIVED",
  ]) {
    const t = { ...task, state, error: "verify first", wake_status: "PENDING" };
    const reply = taskReply("submit_result", { task: t });
    assert.equal(reply.task.state, state);
    assert.equal(reply.task.error, t.error);
    assert.equal(reply.task.wake_status, "PENDING");
    assert.equal(reply.task.report, undefined);
  }
});

test("lightweight waiting retains real findings, follow-up binding, native thread and model", () => {
  const report = {
    work: "57",
    files: [],
    tests: [{ command: "a", outcome: "failed", details: "no" }],
    risks: ["open"],
    issues: ["issue"],
    deviations: ["a"],
  };
  for (const name of ["delegate_task", "await_task_result"]) {
    const input = { ...data, task: { ...task, report } };
    const response = taskReply(name, input);
    assert.equal(response.binding_token, data.binding_token);
    assert.equal(response.task.task_id, task_id);
    assert.equal(response.task.executor.sessionId, task.executor.sessionId);
    assert.deepEqual(response.task.evidence, {
      model: "test-model",
      effort: "low",
    });
    assert.deepEqual(response.task.scoped_diff.files, []);
    const { files, ...expected } = report;
    assert.deepEqual(response.task.report, expected);
    assert.deepEqual(input.task.report.files, []);
    assert.ok(
      JSON.stringify(response).length < JSON.stringify(input).length / 4,
    );
  }
});

test("review, changed workspaces, uncertain delivery and explicit detail calls remain complete", () => {
  for (const variant of [
    { access: "write" },
    { review: true },
    { state: "PAUSED" },
    { state: "REVIEWING" },
    { state: "DELIVERY_UNCERTAIN" },
    { error: "check" },
    { scoped_diff: { files: ["a"] } },
    { scoped_diff: { files: [], patch: "delta" } },
    { scoped_diff: null },
  ]) {
    const value = { ...data, task: { ...task, ...variant } };
    for (const name of [
      "delegate_task",
      "await_task_result",
      "get_task_status",
    ])
      assert.strictEqual(taskReply(name, value), value);
  }
  const wait = {
    status: "RUNNING",
    task_id,
    action_required: "call await_task_result",
  };
  assert.strictEqual(taskReply("await_task_result", wait), wait);
  assert.strictEqual(taskReply("get_task_status", data), data);
  const t = taskReply("get_task_status", data, true).task;
  assert.equal(t.project, task.project);
  assert.equal(t.access, task.access);
  assert.equal(t.executor.sessionId, task.executor.sessionId);
  assert.equal(t.report, undefined);
  assert.equal(t.receipt, undefined);
});

test("native wake mentions audit only for reviewable work, with no report or extra delivery", async () => {
  const origin = { sessionId: "owner" };
  const reviewer = { sessionId: "auditor" };
  const wake = {
    ...task,
    origin,
    reviewer,
    wake_status: "PENDING",
    state: "DELIVERY_UNCERTAIN",
    after_wake: "COMPLETED",
    report: { work: "do not copy private report" },
  };
  for (const [review, state, audit] of [
    [false, "COMPLETED", false],
    [true, "RESULT_RECEIVED", true],
    [true, "PAUSED", false],
    [false, "FAILED", false],
  ]) {
    const sent = [];
    const store = [];
    const entry = { task: { ...wake, review, after_wake: state } };
    const send = async (target, text) => {
      sent.push([target, text]);
    };
    const receipt = { task: { ...entry.task, wake_status: "RECEIVED" } };
    const ctl = async (action, params) => {
      store.push([action, params]);
      return receipt;
    };
    assert.equal(await wakeResult(entry, send, ctl), receipt);
    await wakeResult({ ...entry, duplicate: true }, send, ctl);
    await wakeResult(receipt, send, ctl);
    await wakeResult({ task }, send, ctl);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], review ? reviewer : origin);
    const message = sent[0][1];
    assert.ok(message.includes(task_id));
    assert.equal(message.includes("submit_review"), audit);
    assert.ok(!message.includes(wake.report.work));
    assert.deepEqual(store, [
      ["wake_sent", { task_id, round: 0, queued: true }],
    ]);
  }
});

test("lost wake acknowledgements never retry the native message or roll back the result", async () => {
  const pending = {
    task: { ...task, wake_status: "PENDING", round: 2, review: true },
  };
  let sends = 0;
  const params = await wakeResult(
    pending,
    async () => {
      sends++;
      throw Error("sensitive transport error");
    },
    async (name, p) => {
      assert.equal(name, "wake_sent");
      return p;
    },
  );
  assert.deepEqual(params, { task_id, round: 2, queued: false });
  let writes = 0;
  await assert.rejects(
    wakeResult(
      pending,
      async () => {
        sends++;
      },
      async () => {
        writes++;
        throw Error("store unavailable");
      },
    ),
    /store unavailable/,
  );
  assert.equal(writes, 1);
  assert.equal(sends, 2);
});
