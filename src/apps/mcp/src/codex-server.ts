import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";
import packageInfo from "../package.json" with { type: "json" };
import { program, environment } from "./client-process.ts";
import { approvalReply } from "./codex-approvals.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import type { Data } from "./native-clients.ts";

export class CodexRpcError extends Error {
  readonly code: number;
  constructor(error: Data) {
    super(String(error.message));
    this.code = error.code;
  }
}

/** Only a refusal of the exact thread/resume is pre-delivery evidence.
 * Never steal the writer, fork a replacement thread, or replay a turn. */
export async function openCodexThread(
  call: (method: string, params: Data) => Promise<Data>,
  resume: string | undefined,
  params: Data,
) {
  try {
    return await call(resume ? "thread/resume" : "thread/start", params);
  } catch (e) {
    if (
      resume &&
      params.threadId === resume &&
      e instanceof CodexRpcError &&
      e.code === -32600 &&
      e.message === "thread " + resume + " already has an active writer"
    ) {
      throw new DeliveryRefused(
        "Codex 原会话正由其他窗口或进程占用，本轮任务正文未发送。请等原会话空闲后，从上一轮重新发起续接。",
      );
    }
    throw e;
  }
}

export async function codexServer(
  cwd: string,
  event: (m: Data) => void = () => {},
  allowsTool: (request: Data) => boolean = () => false,
) {
  const child = spawn(
    program("codex"),
    ["app-server", "--listen", "stdio://"],
    {
      cwd,
      env: environment(),
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  return codexConnection(child, event, allowsTool);
}

export async function codexConnection(
  child: ChildProcessByStdio<Writable, Readable, null>,
  event: (m: Data) => void = () => {},
  allowsTool: (request: Data) => boolean = () => false,
) {
  let sequence = 0;
  const pending = new Map<
    number,
    { finish: (value: Data) => void; fail: (e: Error) => void }
  >();
  const write = (v: Data) => child.stdin.write(JSON.stringify(v) + "\n");
  let ended = false;
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => {
      ended = true;
      resolve();
    }),
  );
  const stop = (e: Error) => {
    for (const entry of [...pending.values()]) entry.fail(e);
    pending.clear();
  };
  child.once("error", stop);
  child.once("close", () => stop(Error("Codex app-server closed")));
  child.stdin.on("error", stop);
  createInterface({ input: child.stdout }).on("line", (line) => {
    let m: Data;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (!m || typeof m !== "object") return;
    if (m.method && m.id != null) {
      const { response, denied } = approvalReply(m, allowsTool);
      write(response);
      if (denied) event({ method: "synapse/approvalDenied", params: m.params });
      return;
    }
    if (m.id == null) {
      event(m);
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    if (m.error) p.fail(new CodexRpcError(m.error));
    else p.finish(m.result);
  });
  function call(method: string, params: Data, timeout = 8000): Promise<Data> {
    if (ended || child.stdin.writableEnded)
      return Promise.reject(Error("Codex app-server closed"));
    return new Promise((resolve, reject) => {
      const id = ++sequence,
        timer = setTimeout(
          () => end(reject, Error(method + " timeout")),
          timeout,
        );
      function end(cb: Function, x: unknown) {
        clearTimeout(timer);
        pending.delete(id);
        cb(x);
      }
      pending.set(id, {
        finish: (v) => end(resolve, v),
        fail: (e) => end(reject, e),
      });
      write({ id, method, params });
    });
  }
  // Give the owned stdio server time to release its writer lease. Killing
  // immediately after EOF can leave the very next resume blocked.
  async function shutdown(threadId?: string) {
    if (threadId && !ended)
      await call("thread/unsubscribe", { threadId }, 1000).catch(() => {});
    if (ended) return;
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const fallback = setTimeout(() => {
        if (!ended) child.kill();
        resolve();
      }, 2500);
      void closed.then(() => {
        clearTimeout(fallback);
        resolve();
      });
    });
  }
  let closing: Promise<void> | undefined;
  const close = (threadId?: string) => (closing ??= shutdown(threadId));
  try {
    await call("initialize", {
      clientInfo: { name: "synapse", version: packageInfo.version },
      capabilities: { experimentalApi: true },
    });
    write({ method: "initialized" });
    return { call, close };
  } catch (e) {
    await close();
    throw e;
  }
}
