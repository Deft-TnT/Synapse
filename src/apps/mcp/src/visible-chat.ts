import { bare, canonical, sessionProject } from "./binding.ts";
import { agyChatProof } from "./agy-projects.ts";
import { codexServer } from "./codex-server.ts";
import { pathToFileURL } from "node:url";
import type { Data } from "./native-clients.ts";

export function visibleReceiver(
  client: string,
  id: string | undefined,
  project: string,
  roots: Set<string>,
  sessions: Data[],
  cwd: string,
) {
  if (
    !["codex", "antigravity"].includes(client) ||
    !id ||
    id.startsWith("await-")
  )
    throw Error("接收任务需要宿主提供原生会话 ID，请从目标项目的对话中操作。");
  const key = canonical(project);
  const indexed = sessions
    .filter(
      (s) =>
        !s.parentId &&
        (s.source ?? s.client) === client &&
        typeof s.id === "string" &&
        bare(client, s.id) === id,
    )
    .map(sessionProject)
    .filter(Boolean);
  if (
    (roots.size && !roots.has(key)) ||
    indexed.some((root) => root !== key) ||
    (!roots.size && !indexed.length && canonical(cwd) !== key)
  )
    throw Error("当前对话无法证明属于交接目录，请在相同本机项目中接收。");
  return { client, sessionId: id, project: key, binding: "native-visible" };
}

export async function codexChatRoot(
  id: string,
  cwd: string,
  connect = codexServer,
) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return;
  const server = await connect(cwd);
  try {
    const { thread } = await server.call("thread/read", {
      threadId: id,
      includeTurns: false,
    });
    if (thread?.id === id && typeof thread.cwd === "string")
      return canonical(thread.cwd);
  } finally {
    await server.close();
  }
}

// Resolve the native project independently of the request's path hint.
export async function codexSenderRoots(
  id: string,
  sessions: Data[],
  cwd: string,
  read = codexChatRoot,
  host = new Set<string>(),
) {
  const known = new Set<string>();
  for (const s of sessions) {
    if (
      s.parentId ||
      (s.source ?? s.client) !== "codex" ||
      typeof s.id !== "string" ||
      bare("codex", s.id) !== id
    )
      continue;
    const path = sessionProject(s);
    if (path) known.add(path);
  }
  if (known.size === 1) return [pathToFileURL([...known][0]).href];
  if (!known.size) {
    const current = await read(id, cwd).catch(() => undefined);
    if (current) return [pathToFileURL(current).href];
    if (host.size === 1) return [pathToFileURL([...host][0]).href];
  }
  throw Error(
    "无法唯一确认 Codex 原会话的项目，请核对 project_path 和当前工作区，等待会话同步后重试。",
  );
}

// A just-created desktop chat can be missing from the monitor. In that case
// only a native project or an exact thread/read may supply the missing root.
export async function receiveInProject(
  client: string,
  id: string | undefined,
  project: string,
  roots: Set<string>,
  sessions: Data[],
  cwd: string,
  verifyAgy = agyChatProof,
) {
  const key = canonical(project);
  if (
    !id ||
    roots.size ||
    sessions.some(
      (s) =>
        (s.source ?? s.client) === client &&
        typeof s.id === "string" &&
        bare(client, s.id) === id &&
        sessionProject(s),
    ) ||
    canonical(cwd) === key
  )
    return visibleReceiver(client, id, project, roots, sessions, cwd);
  let checked = false;
  if (client === "antigravity") checked = await verifyAgy(project, id);
  if (client === "codex") checked = (await codexChatRoot(id, cwd)) === key;
  return visibleReceiver(
    client,
    id,
    project,
    checked ? new Set([key]) : roots,
    sessions,
    cwd,
  );
}

export function visibleRequest(p: Data, source: string, previous: Data) {
  if (
    !["codex", "antigravity"].includes(source) ||
    !["codex", "antigravity"].includes(p.target) ||
    source === p.target ||
    p.access !== "read" ||
    p.review !== false ||
    p.model ||
    p.effort ||
    p.repair_rounds ||
    p.parent_task_id ||
    p.wait_mode === "async" ||
    (p.continue_task_id && previous.route !== "visible")
  )
    throw Error(
      "指定对话接收仅支持反重力与 Codex 的只读交接。使用对话当前模型，请勿指定模型、推理等级、修订或审计。",
    );
  return {
    ...p,
    route: "visible",
    delivery: "visible",
    wait_mode: "await",
    selection: { model: null, effort: null },
  };
}

export function visibleResponse(t: Data, mid: string) {
  const ready = t.state === "AWAITING_RECEIVER";
  return {
    status: ready ? "AWAITING_RECEIVER" : t.state,
    task_id: t.task_id,
    message_id: mid,
    ...(ready
      ? {
          accept_in_target: {
            tool: "accept_task",
            arguments: { task_id: t.task_id, project_path: t.project },
          },
          receiver_until: t.receiver_until,
          action_required:
            "请在同一目录的目标对话调用 accept_task。使用该对话当前模型，5 分钟内有效。发起端用 await_task_result 续等，勿重发。",
        }
      : { action_required: "get_task_status" }),
  };
}
