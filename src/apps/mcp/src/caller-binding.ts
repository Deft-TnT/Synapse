import {
  codexChatRoot,
  codexSenderRoots,
  receiveInProject,
} from "./visible-chat.ts";
import { desktopChatRoots } from "./agy-projects.ts";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import { bare, bind, canonical, workspaceRoots } from "./binding.ts";
import type { Data } from "./native-clients.ts";
import { control } from "./task-bridge.ts";

type Continuation = {
  token: string;
  actor: Data;
  nativeId?: string;
  lastUsed: number;
};

export function connectionBinding(
  server: McpServer,
  client: string,
  readCodex = codexChatRoot,
) {
  const connection = randomUUID();
  const continuations = new Map<string, Continuation>();
  const candidates = new Map<string, number>();

  async function resolve(
    name: string,
    p: Data,
    snapshot: Data,
    meta?: Data | null,
  ) {
    const now = Date.now();
    for (const [id, entry] of candidates)
      if (entry < now) candidates.delete(id);
    for (const [id, entry] of continuations)
      if (entry.lastUsed < now - 7 * 86400000) continuations.delete(id);
    let roots = server.server.getClientCapabilities()?.roots
      ? (
          await server.server
            .listRoots({}, { timeout: 2500 })
            .catch(() => ({ roots: [] }))
        ).roots.map((v) => v.uri)
      : [];
    const envId =
      client === "codex"
        ? process.env.CODEX_THREAD_ID
        : client === "antigravity"
          ? process.env.ANTIGRAVITY_CONVERSATION_ID
          : undefined;
    const named =
      snapshot.named ?? meta ?? (envId ? { client, sessionId: envId } : null);
    if (named && named.client !== client)
      throw Error("宿主会话与已注册的客户端不匹配");
    const exact = named?.sessionId && bare(client, named.sessionId);
    if (
      client === "antigravity" &&
      exact &&
      ["delegate_task", "list_sessions", "accept_task"].includes(name)
    )
      roots = await desktopChatRoots(exact, roots);
    if (
      client === "codex" &&
      exact &&
      ["delegate_task", "list_sessions", "accept_task"].includes(name) &&
      (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(exact) ||
        (!roots.length && !p.project_path))
    ) {
      // A project_path is only a hint. An unindexed native thread can
      // still prove that this hint points to another directory.
      const host = workspaceRoots(roots);
      const actual = await codexSenderRoots(
        exact,
        snapshot.sessions,
        process.cwd(),
        readCodex,
        host,
      );
      if (host.size && ![...workspaceRoots(actual)].every((p) => host.has(p)))
        throw Error("Codex 原会话目录与 MCP 工作区不一致，请核对当前项目。");
      roots = actual;
    }
    const known = continuations.get(p.task_id);
    const scoped = workspaceRoots(roots);
    if (name === "accept_task")
      return {
        actor: await receiveInProject(
          client,
          exact,
          p.project_path,
          scoped,
          snapshot.sessions,
          process.cwd(),
        ),
        nativeId: exact,
      };
    const matchesSession =
      !exact || !known?.nativeId || exact === known.nativeId;
    // A shared relay does not identify its caller. Without a token, reuse
    // only the transport's sole known session (or matching native metadata).
    const uniqueOrigin =
      known &&
      [...continuations.values()].every(
        (v) =>
          v.actor.project === known.actor.project &&
          v.actor.sessionId === known.actor.sessionId,
      );
    const indexedElsewhere =
      !exact &&
      known &&
      snapshot.sessions.some(
        (row: Data) =>
          (row.source ?? row.client) === client &&
          !row.parentId &&
          typeof row.id === "string" &&
          bare(client, row.id) !== known.actor.sessionId &&
          Math.abs(now - Date.parse(row.updatedAt)) <= 15 * 60000,
      );
    if (
      p.binding_token &&
      (!known || p.binding_token !== known.token || !matchesSession)
    )
      throw Error("续等凭据与当前任务或会话不一致");
    if (
      known &&
      matchesSession &&
      (p.binding_token ||
        (exact && exact === known.nativeId) ||
        (uniqueOrigin && !indexedElsewhere))
    ) {
      if (
        (scoped.size && !scoped.has(known.actor.project)) ||
        (p.project_path && canonical(p.project_path) !== known.actor.project)
      )
        throw Error("续等工作区与原任务不一致");
      known.lastUsed = now;
      return { actor: known.actor };
    }
    if (exact && p.task_id) {
      // Accepted tasks can precede the client's first indexed transcript.
      // The store returns a project only for the exact authenticated role.
      const args = { task_id: p.task_id, session_id: exact };
      const locate = () =>
        control("locate", undefined, args).catch(() => ({}) as Data);
      let record = await locate();
      const deadline = Date.now() + 2200;
      while (record.awaiting_receipt && Date.now() < deadline) {
        await sleep(150);
        record = await locate();
      }
      const actor = record.actor;
      if (actor) {
        if (
          (scoped.size && !scoped.has(actor.project)) ||
          (p.project_path && canonical(p.project_path) !== actor.project)
        )
          throw Error("会话记录属于其他项目，请核对当前工作区");
        return { actor };
      }
    }
    if (
      p.confirmed_session &&
      !candidates.has(bare(client, p.confirmed_session))
    )
      throw Error("请先获取候选会话");
    const initial =
      (name === "delegate_task" &&
        (p.wait_mode === "await" ||
          (p.wait_mode === "auto" &&
            ["antigravity", "codex"].includes(client)))) ||
      name === "list_sessions";
    const result = bind(
      client,
      roots,
      process.cwd(),
      snapshot.sessions,
      named,
      p.confirmed_session && bare(client, p.confirmed_session),
      now,
      {
        project: p.project_path,
        session: p.caller_session_id,
        connection: connection + (p.message_id ?? ""),
        awaiting: initial || (!!exact && name !== "delegate_task"),
        continuation: !!p.task_id || name === "list_sessions",
      },
    );
    if (!result.actor) {
      for (const row of result.candidates)
        candidates.set(row.sessionId, now + 60000);
      return {
        problem: {
          status: result.candidates.length
            ? "CONFIRM_SESSION"
            : "WORKSPACE_REQUIRED",
          ...result,
        },
      };
    }
    return {
      actor: result.actor,
      nativeId:
        exact ||
        (result.actor.sessionId.startsWith("await-")
          ? undefined
          : result.actor.sessionId),
    };
  }

  function continuation(result: Data, actor: Data, nativeId?: string) {
    const task = result.task_id ?? result.task?.task_id;
    if (typeof task !== "string") return result;
    const token = continuations.get(task)?.token ?? randomUUID();
    continuations.set(task, { token, actor, nativeId, lastUsed: Date.now() });
    return { ...result, task_id: task, binding_token: token };
  }
  return { resolve, continuation };
}
