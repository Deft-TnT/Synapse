import { codexAnswer, codexMeter } from "./native-usage.ts";
import { trackTurn } from "./active-turns.ts";
import { codexServer, openCodexThread } from "./codex-server.ts";
import { canonical, directory } from "./binding.ts";
import { isSynapseRegistration } from "./codex-approvals.ts";
import {
  attachUnassigned,
  codexProject,
  nameThread,
  verifyAssignment,
} from "./codex-projects.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import type { ProjectGate } from "./project-gate.ts";
export { codexServer } from "./codex-server.ts";
export { command, environment, program } from "./client-process.ts";

import { open, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { homedir } from "node:os";

export type Data = Record<string, any>;
export async function codexCatalog(
  cwd: string,
  inspect?: (
    call: Awaited<ReturnType<typeof codexServer>>["call"],
  ) => Promise<string>,
) {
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
      ...(inspect ? { projectCheck: await inspect(s.call) } : {}),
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
    await s.close();
  }
}
// Match the desktop's MXC preference for a new Windows app-server session.
// This is a per-thread hint. Codex still enforces its sandbox, approvals and
// managed policy, and an explicit client preference wins.
export function threadConfig(
  cfg: Data | null,
  effort?: string,
  windows = process.platform === "win32",
) {
  const config: Data = {};
  if (effort) config.model_reasoning_effort = effort;
  if (windows && cfg?.config && cfg.config.features?.prefer_mxc == null)
    config.features = { prefer_mxc: true };
  return Object.keys(config).length ? { config } : {};
}

export async function codexStart(
  cwd: string,
  text: string,
  choice: Data,
  resume: string | undefined,
  notify: (state: string, msg: string) => void,
  sandbox?: "read-only",
  title?: string,
  gate: ProjectGate = {},
) {
  cwd = directory(cwd);
  const answer = gate.direct ? codexAnswer() : undefined;
  let sent = false;
  let threadId: string | undefined;
  let turnId: string | undefined;
  let registered = false;
  let denied = false;
  let completed: Data | undefined;
  let closing = false;
  let release: (() => void) | undefined;
  const finish = () => {
    if (!completed || !turnId || completed.id !== turnId || closing) return;
    closing = true;
    if (
      gate.direct &&
      answer &&
      threadId &&
      completed.status === "completed" &&
      !denied
    )
      gate.direct(answer.read(threadId, turnId, !resume));
    else if (completed.status === "failed")
      notify("FAILED", completed.error?.message || "Codex turn failed");
    else if (denied)
      notify(
        "WAITING_APPROVAL",
        "Codex 本轮已结束。有操作需要批准，且尚未收到回传。",
      );
    else notify("PAUSED", "Codex 本轮已结束，等待结构化回传。");
    release?.();
    // A desktop deep link can only attach after this app-server has released
    // the native thread writer. Never open an interrupted or unconfirmed turn.
    const canOpen = completed.status === "completed";
    void s.close(threadId).then(
      () => gate.codexReleased?.(canOpen),
      () => gate.codexReleased?.(false),
    );
  };
  const inThread = (p: Data | undefined) =>
    !!threadId &&
    p?.threadId === threadId &&
    (!p.turnId || !turnId || p.turnId === turnId);
  const s = await codexServer(
    cwd,
    (m) => {
      if (answer && inThread(m.params)) answer.observe(m);
      if (m.method === "synapse/approvalDenied" && inThread(m.params))
        denied = true;
      if (m.method === "turn/completed" && inThread(m.params)) {
        completed = m.params.turn;
        finish();
      }
    },
    (p) => !gate.direct && registered && inThread(p),
  );
  try {
    const cfg = await s.call("config/read", { cwd }).catch(() => null);
    registered = isSynapseRegistration(
      cfg?.config?.mcp_servers?.synapse,
      process.env.SYNAPSE_LAUNCHER,
    );
    const project = await codexProject(s.call, cwd, gate);
    const data = await openCodexThread(s.call, resume, {
      cwd,
      ...(sandbox ? { sandbox } : {}),
      ...(resume ? { threadId: resume } : {}),
      ...(!resume ? { projectId: project.id } : {}),
      ...(!resume && choice.model ? { model: choice.model } : {}),
      ...threadConfig(cfg, resume ? undefined : choice.effort),
    });
    const folders = [data.cwd, data.thread.cwd].filter(
      (folder) => typeof folder === "string",
    );
    if (
      !folders.length ||
      folders.some((folder) => canonical(folder) !== canonical(cwd))
    )
      throw Error(
        "Codex resolved a different working directory before first input",
      );
    if (
      (resume && data.thread.id !== resume) ||
      (!resume &&
        ((choice.model && data.model !== choice.model) ||
          (choice.effort &&
            data.reasoningEffort != null &&
            data.reasoningEffort !== choice.effort)))
    )
      throw Error(
        "Codex resolved a different session, model or effort before first input",
      );
    const id: string = data.thread.id;
    if (!id) throw Error("Codex did not return a native thread");
    threadId = id;
    let thread = data.thread;
    if (resume && !thread.projectId) {
      await gate.check?.();
      thread = await attachUnassigned(s.call, thread, cwd, resume, project.id);
    }
    await verifyAssignment(thread, cwd, project);
    if (!resume && title) await nameThread(s.call, id, cwd, title);
    await gate.check?.();
    sent = true;
    const turn = await s.call("turn/start", {
      threadId: id,
      input: [{ type: "text", text, text_elements: [] }],
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { effort: choice.effort } : {}),
    });
    turnId = turn.turn?.id;
    if (!turnId || (turn.turn.threadId && turn.turn.threadId !== id))
      throw Error("Codex did not confirm a turn in the requested thread");
    // The thread response can still describe the preceding turn. Only the
    // turn response or its rollout can identify an accepted resume model.
    const acceptedModel =
      turn.turn.model ?? turn.model ?? (resume ? undefined : data.model);
    release = trackTurn("codex", id, async () => {
      await s.call("turn/interrupt", { threadId: id, turnId });
    });
    finish();
    return {
      session_id: id,
      turn_id: turnId,
      rollout: data.thread.path,
      ...(resume ? { resumed: true } : {}),
      ...(typeof acceptedModel === "string"
        ? { accepted_model: acceptedModel }
        : {}),
      route: "app-server",
      project_id: project.id,
      project_scope: project.desktop ? "mapped" : "server",
      ...(project.desktop ? { desktop_project_id: project.desktop.id } : {}),
    };
  } catch (e) {
    await s.close(threadId);
    if (!sent && !(e instanceof DeliveryRefused))
      throw new DeliveryRefused(
        "无法确认 Codex 项目、会话或模型，未发送任务正文。请检查桌面项目与 CLI 版本。",
      );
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
      await s.close();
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
    const meter = codexMeter(receipt.turn_id, !!receipt.resumed);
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
      if (session) meter.read(row);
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
          ...(meter.usage() ? { usage: meter.usage() } : {}),
        }
      : {};
  } finally {
    await f.close();
  }
}

export { cliStart, cliArguments, conversation } from "./cli-clients.ts";
