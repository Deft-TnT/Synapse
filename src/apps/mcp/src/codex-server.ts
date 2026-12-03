import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import packageInfo from "../package.json" with { type: "json" };
import { program, environment } from "./client-process.ts";
import { approvalReply } from "./codex-approvals.ts";
import type { Data } from "./native-clients.ts";

export class CodexRpcError extends Error {
  readonly code: number;
  constructor(error: Data) {
    super(String(error.message));
    this.code = error.code;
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
  let sequence = 0;
  const pending = new Map<
    number,
    { finish: (value: Data) => void; fail: (e: Error) => void }
  >();
  const write = (v: Data) => child.stdin.write(JSON.stringify(v) + "\n");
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
  function call(method: string, params: Data): Promise<Data> {
    return new Promise((resolve, reject) => {
      const id = ++sequence,
        timer = setTimeout(() => end(reject, Error(method + " timeout")), 8000);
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
  const close = () => {
    child.stdin.end();
    child.kill();
  };
  try {
    await call("initialize", {
      clientInfo: { name: "synapse", version: packageInfo.version },
      capabilities: { experimentalApi: true },
    });
    write({ method: "initialized" });
    return { call, close };
  } catch (e) {
    close();
    throw e;
  }
}
