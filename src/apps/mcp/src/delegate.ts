import { visibleRequest, visibleResponse } from "./visible-chat.ts";
import { randomUUID } from "node:crypto";
import {
  bare,
  canonical,
  selectModel,
  requestedModel,
  returnMode,
  waitSegment,
} from "./binding.ts";
import { handoffDefaults } from "./handoff-model.ts";
import { deliver, watchQueue } from "./queue.ts";
import { catalog, control, host } from "./task-bridge.ts";
import { command, type Data } from "./native-clients.ts";

export async function delegate(
  p: Data,
  actor: Data,
  enabled: (agent: string) => boolean,
  waitFor: (id: string) => Promise<Data>,
) {
  const lightweight = p.access === "read" && p.review === false;
  if (
    !lightweight &&
    (!p.title || !p.requirement || !p.acceptance || !p.message_id)
  )
    throw Error(
      "请为开发或审计任务提供 title、requirement、acceptance、message_id",
    );
  p = {
    ...p,
    title:
      p.title ?? Array.from(p.task.replace(/\s+/g, " ")).slice(0, 64).join(""),
    requirement: p.requirement ?? "仅执行指定的只读任务",
    acceptance: p.acceptance ?? ["回答问题并注明依据或无法验证的部分"],
    message_id: p.message_id ?? randomUUID(),
  };
  const installed = actor.client as string;
  const ctl = (action: string, params: Data) => control(action, actor, params);
  if (p.target === "claude") {
    const auth = JSON.parse(
      await command(
        "claude",
        ["auth", "status", "--json"],
        actor.project,
      ).catch(() => "{}"),
    );
    if (auth.loggedIn !== true)
      throw Error("Claude Code CLI has no confirmed signed-in context");
  }
  const [saved, previous] = await Promise.all([
    control("defaults", undefined, {}, p.target),
    p.continue_task_id ? ctl("continuation", p) : ({} as Data),
  ]);
  if (p.delivery === "visible" || previous.route === "visible") {
    const request = visibleRequest(p, installed, previous);
    const created = await ctl("create", { ...request, bound_reviewer: actor });
    if (created.task.state === "QUEUED")
      watchQueue(created.task.task_id, actor);
    return visibleResponse(created.task, p.message_id);
  }
  const defaults = handoffDefaults(p, saved, previous);
  const useClientDefault =
    p.target === "codex" && !defaults.model && !defaults.effort;
  // The Harness plugin checks its current model list after the desktop host
  // is ready; an offline catalog read must not prevent that launch.
  const deferredCatalog = p.target === "deepseek";
  const available =
    useClientDefault || deferredCatalog
      ? ({} as Data)
      : await catalog(
          p.target,
          actor.project,
          !!(defaults.effort || p.continue_task_id),
        );
  if (available.unavailable)
    throw Error(
      p.target === "antigravity" && p.continue_task_id
        ? "续接 Antigravity 原会话需要已登录的官方 agy CLI。"
        : available.notice,
    );
  const choice = deferredCatalog
    ? requestedModel(p, defaults)
    : selectModel(available, p, defaults);
  let wake = false;
  if (["claude", "deepseek"].includes(installed) && p.wait_mode !== "await") {
    const rows =
      (await host("list_sessions", {}, actor).catch(() => ({}) as Data))
        .sessions ?? [];
    wake = rows.some(
      (v: Data) =>
        v.client === installed &&
        bare(installed, v.id) === actor.sessionId &&
        v.reachable === true,
    );
  }
  let reviewer = actor;
  if (
    p.review !== false &&
    p.reviewer !== "sender" &&
    p.reviewer !== actor.client
  ) {
    if (
      p.reviewer === p.target ||
      !p.reviewer_session_id ||
      !enabled(p.reviewer)
    )
      throw Error("Name an independent reviewer and exact session");
    const available = (await host("list_sessions", {}, actor)).sessions ?? [];
    const row = available.find(
      (v: Data) =>
        v.client === p.reviewer &&
        bare(v.client, v.id) === bare(v.client, p.reviewer_session_id),
    );
    if (
      !row ||
      canonical(row.project) !== actor.project ||
      !["deepseek", "claude"].includes(row.client) ||
      row.reachable !== true
    )
      throw Error(
        "Selected audit session has no live project-bound wake route",
      );
    reviewer = {
      client: row.client,
      sessionId: bare(row.client, row.id),
      project: actor.project,
      binding: "explicit reachable reviewer",
    };
  }
  const mode = returnMode(p.wait_mode, wake);
  const created = await ctl("create", {
    ...p,
    selection: choice,
    route: available.route ?? null,
    bound_reviewer: reviewer,
    wait_mode: mode,
  });
  const id = created.task.task_id;
  if (created.task.state === "QUEUED") watchQueue(id, actor);
  else if (!created.duplicate)
    void deliver(created.task, actor).catch(() => {});
  const result =
    mode === "async"
      ? { status: created.task.state, wait_mode: mode }
      : await waitSegment(id, () => waitFor(id));
  return { ...result, task_id: id, message_id: p.message_id };
}
