import { trackTurn } from "./active-turns.ts";
import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

import { open, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { homedir } from "node:os";

export type Data = Record<string, any>;
const run = promisify(execFile);
export const program = (name: string) =>
  name === "codex"
    ? process.env.SYNAPSE_CODEX_BIN || "codex"
    : name === "claude"
      ? process.env.SYNAPSE_CLAUDE_BIN || "claude"
      : "agy";
export function environment() {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(SYNAPSE_(CALLER|CREDENTIAL)|AGENTHUD_MCP_CLIENT|CODEX_THREAD_ID|CLAUDE_CODE_SESSION_ID|ANTIGRAVITY_(CONVERSATION_ID|CSRF_TOKEN|LS_ADDRESS|PROJECT_ID))$/.test(
        key,
      )
    )
      delete env[key];
  return env;
}
export async function command(agent: string, args: string[], cwd?: string) {
  return (
    await run(program(agent), args, {
      cwd,
      env: environment(),
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 2 ** 20,
    })
  ).stdout;
}
export async function codexServer(
  cwd: string,
  event: (m: Data) => void = () => {},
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
      // A noninteractive relay cannot supply a user's approval or other requested input.
      write({
        id: m.id,
        error: { code: -32001, message: "User input required in the client" },
      });
      event({ method: "synapse/approvalRequired" });
      return;
    }
    if (m.id == null) {
      event(m);
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    if (m.error) p.fail(Error(String(m.error.message)));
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
      clientInfo: { name: "synapse", version: "1" },
      capabilities: { experimentalApi: true },
    });
    write({ method: "initialized" });
    return { call, close };
  } catch (e) {
    close();
    throw e;
  }
}
export async function codexCatalog(cwd: string) {
  const s = await codexServer(cwd);
  try {
    const cfg = (await s.call("config/read", { cwd })).config;
    const models = [];
    let cursor;
    do {
      const page = await s.call("model/list", { cursor });
      models.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    const def = models.find((m) => m.isDefault);
    return {
      models: models.map((m) => ({
        id: m.model || m.id,
        efforts: m.supportedReasoningEfforts.map(
          (e: Data) => e.reasoningEffort,
        ),
      })),
      default: cfg.model ?? def?.model ?? null,
      defaultEffort:
        cfg.model_reasoning_effort ?? def?.defaultReasoningEffort ?? null,
    };
  } finally {
    s.close();
  }
}
export async function codexStart(
  cwd: string,
  text: string,
  choice: Data,
  resume: string | undefined,
  notify: (state: string, msg: string) => void,
  sandbox?: "read-only",
) {
  let turnId: string | undefined;
  let release: (() => void) | undefined;
  const s = await codexServer(cwd, (m) => {
    if (m.method === "synapse/approvalRequired")
      notify("WAITING_APPROVAL", "Codex requires user input");
    if (
      m.method === "turn/completed" &&
      (!turnId || m.params.turn.id === turnId)
    ) {
      if (m.params.turn.status === "failed")
        notify("FAILED", m.params.turn.error?.message || "Codex turn failed");
      else
        notify(
          "PAUSED",
          "Native turn ended. A structured executor report is required.",
        );
      release?.();
      s.close();
    }
  });
  try {
    const data = await s.call(resume ? "thread/resume" : "thread/start", {
      cwd,
      ...(sandbox ? { sandbox } : {}),
      ...(resume ? { threadId: resume } : {}),
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort
        ? { config: { model_reasoning_effort: choice.effort } }
        : {}),
    });
    if (
      (resume && data.thread.id !== resume) ||
      (choice.model && data.model !== choice.model) ||
      (choice.effort &&
        data.reasoningEffort != null &&
        data.reasoningEffort !== choice.effort)
    )
      throw Error(
        "Codex resolved a different session, model or effort before first input",
      );
    const turn = await s.call("turn/start", {
      threadId: data.thread.id,
      input: [{ type: "text", text, text_elements: [] }],
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { effort: choice.effort } : {}),
    });
    turnId = turn.turn.id;
    release = trackTurn("codex", data.thread.id, async () => {
      await s.call("turn/interrupt", { threadId: data.thread.id, turnId });
    });
    return {
      session_id: data.thread.id,
      turn_id: turnId,
      rollout: data.thread.path,
      route: "app-server",
    };
  } catch (e) {
    s.close();
    throw e;
  }
}
export function checkEvidence(
  request: Data,
  evidence: Data,
  acceptedClaudeModel?: string,
) {
  if (
    typeof request.model === "string" &&
    ["opus", "sonnet", "haiku"].includes(request.model) &&
    acceptedClaudeModel?.startsWith("claude-" + request.model + "-")
  ) {
    request = { ...request, model: acceptedClaudeModel };
  }
  for (const key of ["model", "effort"])
    if (request[key] && evidence[key] && request[key] !== evidence[key])
      return "MISMATCH";
  return evidence.model &&
    ["model", "effort"].every((k) => !request[k] || request[k] === evidence[k])
    ? "VERIFIED"
    : "UNVERIFIED";
}
export async function codexEvidence(receipt: Data, project: string) {
  let path = receipt.rollout;
  if (!path) {
    const s = await codexServer(project);
    try {
      path = (await s.call("thread/read", { threadId: receipt.session_id }))
        .thread.path;
    } finally {
      s.close();
    }
  }
  if (!path) return {};
  const dir = await realpath(
    join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions"),
  );
  const rel = relative(dir, await realpath(path));
  if (rel.startsWith("..") || isAbsolute(rel))
    throw Error("Rollout is outside client sessions");
  const f = await open(path);
  try {
    let session = false,
      active = false,
      model,
      effort,
      executed = false;
    for await (const line of f.readLines()) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      const p = row.payload;
      if (row.type === "session_meta") session = p.id === receipt.session_id;
      if (row.type === "turn_context") {
        active = p.turn_id === receipt.turn_id;
        if (active) {
          model = p.model;
          effort = p.effort ?? p.reasoning?.effort;
        }
      }
      if (active && row.type === "event_msg" && p.type === "model_reroute")
        model = p.to_model ?? p.toModel;
      if (
        active &&
        ((row.type === "response_item" &&
          ((p.type === "message" && p.role === "assistant") ||
            p.type === "function_call")) ||
          (row.type === "event_msg" && p.type === "agent_message"))
      ) {
        executed = true;
        if (p.model) model = p.model;
      }
    }
    return session && executed
      ? {
          model,
          effort,
          source: "rollout/turn_context + assistant output",
          turn_id: receipt.turn_id,
        }
      : {};
  } finally {
    await f.close();
  }
}

export { cliStart, cliArguments, conversation } from "./cli-clients.ts";
