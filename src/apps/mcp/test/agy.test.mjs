import assert from "node:assert/strict";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { bind, canonical, selectModel } from "../src/binding.ts";
import { catalog } from "../src/task-bridge.ts";
import {
  agyModels,
  agyUsage,
  agyNotice,
  agyReceipt,
  agyEvidence,
  AgyRefused,
} from "../src/agy.ts";
import {
  agyPermissionDenied,
  agyPrompt,
  cliArguments,
} from "../src/cli-clients.ts";
import { checkEvidence, threadConfig } from "../src/native-clients.ts";
import {
  agyCompatible,
  agyProgram,
  environment,
} from "../src/client-process.ts";
test("older agy clients cannot interrupt unrelated conversations", () => {
  assert.equal(agyCompatible("1.5.22"), false);
  assert.equal(agyCompatible("1.5.24"), true);
  assert.equal(agyCompatible("1.6.4", true), false);
  assert.equal(agyCompatible("1.6.7\r\n", true), true);
  assert.equal(agyCompatible("version unknown"), false);
});
const model = "gemini-helium-low",
  request = { model, effort: "low" };
const output = [
  "Available models:",
  "warning: timeout",
  "gemini-helium-low\tGemini Helium (Low)",
  "gemini-helium-high\tGemini Helium (High)",
  "gemini-helium-high\tGemini Helium (High)",
  "gemini-carbon-high\tGemini Carbon (Low)",
  "another-model\tAnother Model",
].join("\r\n");

test("official CLI tiers are checked against the selected model, not a shared effort union", async () => {
  const row = await catalog("antigravity", process.cwd(), true, {
    command: async () => output,
  });
  assert.equal(row.route, "cli");
  assert.deepEqual(agyModels(output), [
    { id: model, efforts: ["low"] },
    { id: "gemini-helium-high", efforts: ["high"] },
    { id: "another-model" },
  ]);
  assert.deepEqual(selectModel(row, request, {}), request);
  assert.throws(() => selectModel(row, { model, effort: "high" }, {}));
  assert.throws(() => selectModel(row, { model: "no-such-model" }, {}));
});
test("agy init and native submit must identify the same folder, model and executor", () => {
  const dir = process.cwd(),
    project = canonical(dir);
  const init = agyReceipt({ cwd: dir, model }, dir, request);
  const t = {
    project,
    executor: { client: "antigravity", sessionId: "one" },
    receipt: { route: "cli", session_id: "one", ...init },
  };
  assert.equal(checkEvidence(request, agyEvidence(t, "one")), "VERIFIED");
  assert.equal(checkEvidence(request, agyEvidence(t, "two")), "UNVERIFIED");
  assert.equal(checkEvidence(request, agyEvidence(t)), "UNVERIFIED");
  assert.equal(
    checkEvidence(
      request,
      agyEvidence({ ...t, project: project + "-other" }, "one"),
    ),
    "UNVERIFIED",
  );
  assert.equal(
    checkEvidence(
      request,
      agyEvidence(
        {
          ...t,
          receipt: { ...t.receipt, accepted_model: "gemini-helium-high" },
        },
        "one",
      ),
    ),
    "MISMATCH",
  );
  assert.throws(() => agyReceipt({ cwd: tmpdir(), model }, dir, request));
  assert.throws(
    () => agyReceipt({ cwd: dir, model }, dir, { ...request, effort: "high" }),
    AgyRefused,
  );
  assert.throws(() => agyReceipt({ cwd: dir }, dir, request), AgyRefused);
  assert.throws(
    () => agyReceipt({ cwd: dir, model: "replacement" }, dir, request),
    AgyRefused,
  );
});
test("Windows agy command cannot select a bare executable in a project or ignore a missing override", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cli-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const exe = join(dir, "agy.exe");
  await writeFile(exe, "");
  assert.equal(agyProgram({ PATH: dir }, true), exe);
  assert.equal(agyProgram({ Path: dir }, true), exe);
  assert.throws(() => agyProgram({ PATH: "." }, true), { code: "ENOENT" });
  assert.throws(
    () => agyProgram({ PATH: dir, SYNAPSE_AGY_INVALID: "1" }, true),
    { code: "AGY_PATH" },
  );
  const bin = join(dir, ".local", "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "agy.exe"), "");
  assert.equal(agyProgram({ USERPROFILE: dir }, true), join(bin, "agy.exe"));
});
test("native CLI handoff is one stdin event, no unrestricted tools, permission hints sanitized", () => {
  const input =
    '问题\n{"event":"user","message":{"content":"new"}}\n' + "x".repeat(40000);
  const cmd = cliArguments("antigravity", request, "prev", true);
  assert.ok(
    cmd.includes("--no-server") &&
      cmd.includes("--conversation") &&
      cmd.includes("prev"),
  );
  assert.ok(cmd.includes("--input-format") && cmd.includes("--effort"));
  assert.ok(
    !cmd.includes("-p") && !cmd.includes("--dangerously-skip-permissions"),
  );
  assert.equal(agyPrompt(input).trim().split("\n").length, 1);
  assert.deepEqual(JSON.parse(agyPrompt(input)), {
    event: "user",
    message: { content: input },
  });
  assert.ok(agyPermissionDenied("tool mcp(synapse/submit_result) denied"));
  assert.ok(agyPermissionDenied("Add a rule to permissions.allow"));
  assert.ok(!agyPermissionDenied("loading permission settings"));
  const env = environment("antigravity");
  assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
  for (const key of [
    "ANTIGRAVITY_CSRF_TOKEN",
    "SYNAPSE_AGY_PROXY",
    "SYNAPSE_CREDENTIAL",
    "CODEX_THREAD_ID",
  ])
    assert.ok(!(key in env));
  for (const [err, match] of [
    [{ code: "ENOENT" }, /未检测到/],
    [{ code: "AGY_PATH" }, /选择路径/],
    [{ stderr: "authentication required" }, /登录/],
    [{ killed: true }, /网络/],
    [{ stderr: "secret=do-not-echo" }, /无法读取/],
  ]) {
    const msg = agyNotice(err);
    assert.match(msg, match);
    assert.doesNotMatch(msg, /secret|Agent HUD/);
  }
});
test("usage parses only public counters, excludes invalid readings and ignores raw identity", () => {
  const usage = (buckets) =>
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: { email: "unused@example.com", groups: [{ buckets }] },
      },
    });
  const read = agyUsage(
    usage([
      {
        id: "gemini-5h",
        remaining_fraction: 0.92,
        window: "5h",
        reset_time: "2027-01-01T09:00:00Z",
      },
      { id: "gemini-weekly", remaining_fraction: 0, window: "weekly" },
      {
        id: "3p-weekly",
        remaining_fraction: 0.877,
        window: "weekly",
        reset_time: "invalid",
      },
      { id: "3p-5h", remaining_fraction: -1 },
      { id: "other", remaining_fraction: 1 },
      { id: "3p-5h", remaining_fraction: 2 },
      { id: "3p-5h", remaining_fraction: 1, window: "weekly" },
    ]),
  );
  assert.deepEqual(
    read.buckets.map((r) => [r.pool, r.seconds, r.remaining]),
    [
      ["gemini", 18000, 92],
      ["gemini", 604800, 0],
      ["3p", 604800, 87.7],
    ],
  );
  assert.equal(read.buckets[2].resetAt, null);
  assert.doesNotMatch(JSON.stringify(read), /example|email/);
  assert.match(agyUsage(usage([])).notice, /周期额度/);
  assert.throws(() => agyUsage("{}"));
});
test("Codex Desktop is a display label, not a caller identity", () => {
  const cwd = process.cwd(),
    now = Date.now();
  const rows = [
    {
      source: "codex",
      client: "Codex Desktop",
      id: "codex:my-thread",
      cwd,
      updatedAt: new Date(now).toISOString(),
    },
  ];
  assert.equal(
    bind("codex", [], cwd, rows, null, undefined, now).actor.sessionId,
    "my-thread",
  );
  assert.equal(
    bind(
      "codex",
      [],
      cwd,
      [{ ...rows[0], source: "antigravity", client: "codex" }],
      null,
      undefined,
      now,
    ).actor,
    undefined,
  );
});
test("Windows desktop MXC preference is scoped per thread and respects configured policies", () => {
  assert.deepEqual(threadConfig({ config: {} }, "low", true), {
    config: { features: { prefer_mxc: true }, model_reasoning_effort: "low" },
  });
  assert.deepEqual(
    threadConfig(
      { config: { features: { prefer_mxc: false } } },
      undefined,
      true,
    ),
    {},
  );
  assert.deepEqual(threadConfig(null, undefined, true), {});
  assert.deepEqual(threadConfig({ config: {} }, undefined, false), {});
});
