import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/server";
import { bare, bind, canonical } from "./binding.ts";
import type { Data } from "./native-clients.ts";
export function connectionBinding(server: McpServer, client: string) {
  const connection = randomUUID();
  const continuations = new Map<
    string,
    { task: string; actor: Data; nativeId?: string; lastUsed: number }
  >();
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
    const roots = server.server.getClientCapabilities()?.roots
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
    if (p.binding_token) {
      const record = continuations.get(p.binding_token);
      if (
        !record ||
        record.task !== p.task_id ||
        (named?.sessionId &&
          record.nativeId &&
          bare(client, named.sessionId) !== record.nativeId)
      )
        throw Error("续等凭据与当前任务或会话不一致");
      if (
        roots.length &&
        !roots.some(
          (uri) =>
            uri.startsWith("file:") &&
            canonical(fileURLToPath(uri)) === record.actor.project,
        )
      )
        throw Error("续等工作区与原任务不一致");
      record.lastUsed = now;
      if (named?.sessionId) record.nativeId = bare(client, named.sessionId);
      return { actor: record.actor };
    }
    if (p.confirmed_session && !candidates.has(p.confirmed_session))
      throw Error("请先获取候选会话");
    const initial =
      (name === "delegate_task" && p.wait_mode === "await") ||
      name === "list_sessions";
    const result = bind(
      client,
      roots,
      process.cwd(),
      snapshot.sessions,
      named,
      p.confirmed_session,
      now,
      {
        project: p.project_path,
        session: p.caller_session_id,
        connection: connection + (p.message_id ?? ""),
        awaiting: initial || (!!named?.sessionId && name !== "delegate_task"),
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
        (named?.sessionId || p.caller_session_id) &&
        bare(client, named?.sessionId || p.caller_session_id),
    };
  }
  function continuation(result: Data, actor: Data, nativeId?: string) {
    if (actor.binding !== "await-connection") return result;
    const token = randomUUID();
    continuations.set(token, {
      task: result.task_id ?? result.task?.task_id,
      actor,
      nativeId,
      lastUsed: Date.now(),
    });
    return { ...result, binding_token: token };
  }
  return { resolve, continuation };
}
