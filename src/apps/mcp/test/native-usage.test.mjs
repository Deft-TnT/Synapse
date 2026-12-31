import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agyResult,
  counted,
  codexAnswer,
  codexMeter,
} from "../src/native-usage.ts";
import { directQuestion } from "../src/workbench.ts";
import { canonical } from "../src/binding.ts";
import { checkCodexSession } from "../src/workbench-probe.ts";

test("native counters reject missing, impossible or duplicated cache costs", () => {
  assert.deepEqual(counted(23, 3, 21), { input: 23, output: 3, cached: 21 });
  for (const args of [
    [1, 1, 2],
    [-1, 0],
    [0, 0],
    [1.2, 3],
    [Number.MAX_SAFE_INTEGER, 2],
    [1, "9"],
  ])
    assert.equal(counted(...args), undefined);
  const m = {
    conversation_id: "a",
    status: "SUCCESS",
    response: "four",
    usage: { input_tokens: 230, output_tokens: 17, cache_read_tokens: 22 },
  };
  assert.equal(agyResult(m, "other"), undefined);
  assert.equal(agyResult({ ...m, status: "ERROR" }, "a"), undefined);
  assert.deepEqual(agyResult(m, "a").usage, {
    input: 230,
    output: 17,
    cached: 22,
  });
});
const ctx = (turn_id) => ({ type: "turn_context", payload: { turn_id } });
const count = (input_tokens, output_tokens, cached_input_tokens) => ({
  type: "event_msg",
  payload: {
    type: "token_count",
    info: {
      total_token_usage: { input_tokens, output_tokens, cached_input_tokens },
    },
  },
});
test("Codex usage uses only the exact round delta and never estimates a missing previous turn", () => {
  const m = codexMeter("second", true);
  [
    ctx("first"),
    count(90, 20, 10),
    ctx("second"),
    ctx("second"),
    count(110, 21, 20),
    count(130, 25, 36),
    ctx("third"),
    count(200, 30, 40),
  ].forEach(m.read);
  assert.deepEqual(m.usage(), { input: 40, output: 5, cached: 26 });
  for (const before of [
    [],
    [ctx("first")],
    [ctx("old"), count(1, 1, 0), ctx("lost")],
  ]) {
    const short = codexMeter("second", true);
    [...before, ctx("second"), count(130, 25, 36)].forEach(short.read);
    assert.equal(short.usage(), undefined);
  }
});
test("only final answers on the native thread and turn can end a question", () => {
  const a = codexAnswer(),
    turn = { threadId: "a", turnId: "t" };
  const add = (phase, text, patch = {}) =>
    a.observe({
      method: "item/completed",
      params: {
        ...turn,
        ...patch,
        item: { type: "agentMessage", phase, text },
      },
    });
  add("commentary", "working");
  add("final_answer", "other", { threadId: "b" });
  assert.equal(a.read("a", "t", true).work, undefined);
  add("final_answer", "done");
  a.observe({
    method: "thread/tokenUsage/updated",
    params: {
      ...turn,
      tokenUsage: {
        total: { inputTokens: 500, outputTokens: 3, cachedInputTokens: 400 },
      },
    },
  });
  assert.equal(a.read("a", "t", true).work, "done");
  assert.equal(a.read("a", "t", true).usage.cached, 400);
  assert.equal(a.read("a", "t", false).usage, undefined);
});
test("read-only environment check never resumes, creates or sends and rejects wrong or busy chats", async () => {
  const project = canonical(process.cwd());
  const calls = [];
  const read = async (method, params) => {
    calls.push([method, params]);
    return { thread: { id: "a", cwd: project } };
  };
  assert.match(await checkCodexSession(read, project, "a"), /已核对/);
  assert.deepEqual(calls, [
    ["thread/read", { threadId: "a", includeTurns: false }],
  ]);
  await assert.rejects(checkCodexSession(read, "another", "a"));
  await assert.rejects(checkCodexSession(read, project, "b"));
  await assert.rejects(
    checkCodexSession(
      async () => ({
        thread: { id: "a", cwd: project, status: { type: "active" } },
      }),
      project,
      "a",
    ),
  );
});
test("direct single turn sends exactly once, low effort only, waits for release and reports no second model call", async () => {
  const project = canonical(process.cwd());
  const job = {
    project,
    origin: { client: "synapse" },
    executor: { client: "codex", project },
    access: "read",
    review: false,
    state: "DISPATCHED",
    task_id: "id",
    dispatch_prompt: "only 2+2",
    model_request: { model: "tiny", effort: "low" },
  };
  const output = [],
    send = async (e) => output.push(e);
  let calls = 0;
  const io = {
    codexStart: async (
      cwd,
      prompt,
      choice,
      resume,
      notify,
      sandbox,
      title,
      gate,
    ) => {
      assert.equal(cwd, project);
      assert.equal(prompt, "only 2+2");
      assert.equal(sandbox, "read-only");
      assert.equal(choice.effort, "low");
      assert.equal(resume, undefined);
      await gate.check();
      calls++;
      gate.direct({ work: "4", session_id: "a", turn_id: "t" });
      gate.codexReleased(true);
      return { session_id: "a", turn_id: "t" };
    },
    codexEvidence: async () => ({ model: "tiny", effort: "low", turn_id: "t" }),
  };
  for (const patch of [
    { origin: { client: "codex" } },
    { access: "write" },
    { review: true },
    { model_request: { model: "big", effort: "high" } },
    { executor: { client: "codex", project: "wrong" } },
  ]) {
    await assert.rejects(directQuestion({ ...job, ...patch }, send, io));
  }
  await directQuestion(job, send, io);
  assert.equal(calls, 1);
  assert.deepEqual(
    output.map((x) => x.event),
    ["accepted", "result"],
  );
  assert.equal(output[1].work, "4");
  assert.equal(output[1].model_status, "VERIFIED");
});

test("modern MCP discovery without initialize marks a real tools/list once and ignores probes", async () => {
  const { PassThrough } = await import("node:stream");
  const { DiscoveryTransport } = await import("../src/discovery-transport.ts");
  const transport = new DiscoveryTransport(
    new PassThrough(),
    new PassThrough(),
  );
  await transport.start();
  try {
    let listings = 0;
    transport.listed = async () => {
      listings++;
      return true;
    };
    const reply = (result) => transport.send({ jsonrpc: "2.0", id: 1, result });
    await reply({ capabilities: { tools: {} } });
    await reply({ tools: [{ name: "another" }] });
    assert.equal(listings, 0);
    for (let i = 0; i < 3; i++)
      await reply({ tools: [{ name: "delegate_task" }] });
    assert.equal(listings, 1);
  } finally {
    await transport.close();
  }
});
