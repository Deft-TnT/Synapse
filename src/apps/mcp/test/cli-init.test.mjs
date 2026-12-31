import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { receiveInit, agyPrompt } from "../src/cli-clients.ts";
import { AgyRefused, agyModels } from "../src/agy.ts";
import { codexProgram } from "../src/client-process.ts";

const choice = { model: "gemini-helium-low", effort: "low" };
const folder = process.cwd();
const text = "read exactly one file\nno writes";
const init = {
  event: "init",
  conversation_id: "same",
  init: { cwd: folder, model: choice.model },
};
function native(confirm) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill() {
      this.stopped = true;
      return true;
    },
  });
  const states = [];
  const receipt = receiveInit(
    child,
    "antigravity",
    folder,
    text,
    choice,
    "same",
    true,
    (s, m) => states.push({ s, m }),
    confirm,
  );
  return {
    child,
    states,
    receipt,
    emit: (value) => child.stdout.write(JSON.stringify(value) + "\n"),
  };
}

test("no task bytes reach agy before its original conversation, folder and low model are confirmed", async () => {
  for (const wrong of [
    { ...init, conversation_id: "different" },
    { ...init, init: { cwd: tmpdir(), model: choice.model } },
    { ...init, init: { cwd: folder, model: "gemini-helium-high" } },
  ]) {
    const { child, receipt, emit } = native();
    child.stdout.write("noise\nnull\n");
    assert.equal(child.stdin.readableLength, 0);
    emit(wrong);
    emit(init);
    await assert.rejects(receipt, AgyRefused);
    assert.equal(child.stopped, true);
    assert.equal(child.stdin.readableLength, 0);
    child.emit("close", 1);
  }
});

test("confirmed init sends a single line and a permission refusal forwards no diagnostics", async () => {
  const { child, states, receipt, emit } = native();
  emit({ event: "progress" });
  assert.equal(child.stdin.readableLength, 0);
  emit(init);
  emit(init);
  assert.equal((await receipt).session_id, "same");
  assert.equal(child.stdin.read().toString(), agyPrompt(text));
  assert.equal(child.stdin.readableLength, 0);
  child.stderr.write("MCP tool permission denied. token=private-value\n");
  child.emit("close", 1);
  assert.equal(states.length, 1);
  assert.equal(states[0].s, "WAITING_APPROVAL");
  assert.doesNotMatch(states[0].m, /private-value/);
});
test("Windows Codex fallback ignores relative folders and never starts the project binary", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "codex-lookup-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const exe = join(dir, "codex.exe");
  await writeFile(exe, "");
  assert.equal(codexProgram({ PATH: dir }, true), exe);
  assert.throws(() => codexProgram({ Path: "." }, true), { code: "ENOENT" });
  assert.throws(
    () => codexProgram({ PATH: dir, SYNAPSE_CODEX_BIN: "codex.exe" }, true),
    { code: "ENOENT" },
  );
  assert.equal(codexProgram({ SYNAPSE_CODEX_BIN: exe }, true), exe);
  assert.deepEqual(
    agyModels("warning: loading\nplainid\tDisplay name\ninitializing tools"),
    [{ id: "plainid" }],
  );
});
test("a project warning, confirmed cancellation and process death during project checks send no prompt", async () => {
  for (const race of ["warning", "cancel", "close"]) {
    let finish;
    const pending = new Promise((r) => {
      finish = r;
    });
    const { child, receipt, emit } = native(async () => {
      await pending;
      if (race === "cancel") throw Error("cancelled");
      return { project_id: "ag" };
    });
    emit(init);
    emit(init);
    if (race === "warning")
      child.stderr.write('warning: project "missing" not found\n');
    if (race === "close") child.emit("close", 0);
    finish();
    await assert.rejects(receipt, AgyRefused);
    assert.equal(child.stdin.readableLength, 0);
  }
});
test("a slow native project check and repeated init produce a single delivery", async () => {
  let finish;
  const pending = new Promise((r) => {
    finish = r;
  });
  const { child, receipt, emit } = native(async () => {
    await pending;
    return { project_id: "confirmed" };
  });
  emit(init);
  emit(init);
  assert.equal(child.stdin.readableLength, 0);
  finish();
  assert.equal((await receipt).project_id, "confirmed");
  assert.equal(child.stdin.read().toString(), agyPrompt(text));
  child.emit("close", 0);
});
