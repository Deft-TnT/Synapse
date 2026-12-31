import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import assert from "node:assert/strict";
import test from "node:test";
import {
  codexConnection,
  CodexRpcError,
  openCodexThread,
} from "../src/codex-server.ts";
import { deliveryFault } from "../src/delivery-errors.ts";

test("a busy Codex writer refuses only the matching resume, never resends or creates a new thread", async () => {
  const error = new CodexRpcError({
    code: -32600,
    message: "thread abc already has an active writer",
  });
  const calls = [];
  const open = async (method) => {
    calls.push(method);
    throw error;
  };
  await assert.rejects(
    openCodexThread(open, "abc", { threadId: "abc" }),
    (e) => {
      const problem = deliveryFault(e);
      assert.equal(problem.state, "FAILED");
      assert.match(problem.error, /原会话.*未发送/);
      assert.doesNotMatch(problem.error, /abc/);
      return true;
    },
  );
  assert.deepEqual(calls, ["thread/resume"]);
  for (const other of ["xyz", undefined]) {
    await assert.rejects(
      openCodexThread(open, other, { threadId: other }),
      (e) => deliveryFault(e).state === "DELIVERY_UNCERTAIN",
    );
  }
  assert.equal(deliveryFault(error).state, "DELIVERY_UNCERTAIN");
  assert.equal(
    deliveryFault(Error("turn/start timeout")).state,
    "DELIVERY_UNCERTAIN",
  );
});
for (const missing of [false, true]) {
  test(
    "Codex unsubscribes once then closes stdin and waits for exit" +
      (missing ? " on older servers" : ""),
    async () => {
      const records = [];
      const p = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill() {
          records.push("kill");
        },
      });
      p.stdin.on("data", (line) => {
        const { id, method, params } = JSON.parse(line);
        records.push(method);
        if (method === "thread/unsubscribe")
          assert.deepEqual(params, { threadId: "abc" });
        if (id != null)
          queueMicrotask(() => {
            const reply =
              missing && method === "thread/unsubscribe"
                ? { id, error: { code: -32601, message: "unknown method" } }
                : { id, result: {} };
            p.stdout.write(JSON.stringify(reply) + "\n");
          });
      });
      p.stdin.on("finish", () => {
        records.push("eof");
        setImmediate(() => {
          records.push("exited");
          p.stdout.end();
          p.emit("close", 0);
        });
      });
      const s = await codexConnection(p);
      await Promise.all([s.close("abc"), s.close("abc")]);
      assert.deepEqual(records, [
        "initialize",
        "initialized",
        "thread/unsubscribe",
        "eof",
        "exited",
      ]);
      await assert.rejects(s.call("thread/start", {}), /closed/);
    },
  );
}
