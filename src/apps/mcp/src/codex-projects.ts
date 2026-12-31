import { createHash } from "node:crypto";
import { basename } from "node:path";
import { canonical, directory } from "./binding.ts";
import { CodexRpcError } from "./codex-server.ts";
import {
  desktopProject,
  ensureDesktop,
  type DesktopProject,
} from "./codex-desktop.ts";
import {
  sameDirectory,
  withRegistration,
  type ProjectGate,
} from "./project-gate.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import type { Data } from "./native-clients.ts";

type Call = (method: string, params: Data) => Promise<Data>;
const absent = (error: unknown, method: string) =>
  error instanceof CodexRpcError &&
  (error.code === -32601 ||
    (error.code === -32600 &&
      error.message.startsWith(
        "Invalid request: unknown variant " + "`" + method + "`",
      )));

export async function projectFor(
  call: Call,
  cwd: string,
  desktop?: DesktopProject,
): Promise<string> {
  let cursor: string | null = null;
  const visited = new Set<string>();
  const key = canonical(cwd);
  const matches = new Set<string>();
  try {
    do {
      const page = await call("project/list", { cursor, limit: 100 });
      if (!Array.isArray(page?.data))
        throw new DeliveryRefused("Codex 项目列表不可用，未发送任务正文。");
      for (const project of page.data) {
        if (
          typeof project?.id !== "string" ||
          !project.id ||
          !Array.isArray(project.roots)
        )
          continue;
        // A parent repository, a same-named clone and a second worktree must
        // never act as substitutes for the caller's exact directory.
        if (project.roots.some((r: Data) => sameDirectory(r?.path, key)))
          matches.add(project.id);
      }
      cursor = page.nextCursor ?? null;
      if (cursor && (visited.size >= 99 || visited.has(cursor)))
        throw new DeliveryRefused("Codex 项目列表不完整，请刷新后重试。");
      if (cursor) visited.add(cursor);
    } while (cursor);
    if (desktop) {
      const valid = desktop.serverIds.filter((id) => matches.has(id));
      if (valid.length !== 1)
        throw new DeliveryRefused(
          "Codex 侧栏与服务端的项目目录不一致，请核对项目后重试。",
        );
      return valid[0];
    }
    if (matches.size > 1)
      throw new DeliveryRefused(
        "多个 Codex 项目使用同一目录，请在 Codex 中解除重复项目关联。",
      );
    if (matches.size === 1) return [...matches][0];
    const made = await call("project/create", {
      name: basename(directory(cwd)) || "Synapse",
      roots: [{ path: directory(cwd) }],
      idempotencyKey:
        "synapse-" + createHash("sha256").update(key).digest("hex"),
    });
    if (
      typeof made.project?.id !== "string" ||
      !made.project.id ||
      !made.project.roots?.some((r: Data) => sameDirectory(r?.path, key))
    )
      throw new DeliveryRefused("Codex 未确认新项目的工作目录。");
    return made.project.id as string;
  } catch (error) {
    if (absent(error, "project/list") || absent(error, "project/create"))
      throw new DeliveryRefused(
        "此版本 Codex 不支持项目登记，请升级 Codex 后重试。未创建独立对话。",
      );
    throw error;
  }
}

export async function codexProject(call: Call, cwd: string, gate: ProjectGate) {
  return withRegistration("codex", cwd, async () => {
    const desktop =
      process.platform === "win32" ? await ensureDesktop(cwd, gate) : undefined;
    await gate.check?.();
    const id = await projectFor(call, cwd, desktop);
    if (gate.previousId && gate.previousId !== id)
      throw new DeliveryRefused(
        "Codex 原会话的项目关联已改变，请先核对原项目。",
      );
    return { id, desktop };
  });
}

export async function verifyAssignment(
  thread: Data,
  cwd: string,
  project: { id: string; desktop?: DesktopProject },
) {
  if (
    thread.projectId !== project.id ||
    !sameDirectory(thread.cwd, canonical(cwd))
  )
    throw new DeliveryRefused(
      "Codex 未确认指定项目和工作目录，本轮未发送任务正文。",
    );
  if (project.desktop) {
    const current = await desktopProject(cwd);
    if (
      current?.id !== project.desktop.id ||
      !current.serverIds.includes(project.id)
    )
      throw new DeliveryRefused("Codex 桌面项目已变化，本轮未发送任务正文。");
  }
}
// Upgrade only the resumed, unassigned Synapse thread. Never move a chat
// out of another project to force a match.
export async function attachUnassigned(
  call: Call,
  thread: Data,
  cwd: string,
  id: string,
  projectId: string,
) {
  if (thread.id !== id || !sameDirectory(thread.cwd, canonical(cwd)))
    throw new DeliveryRefused("续接的 Codex 原对话与项目不匹配。");
  if (thread.projectId) return thread;
  await call("thread/metadata/update", { threadId: id, projectId });
  const next = (
    await call("thread/read", { threadId: id, includeTurns: false })
  ).thread;
  if (
    next?.id !== id ||
    next.projectId !== projectId ||
    !sameDirectory(next.cwd, canonical(cwd))
  )
    throw new DeliveryRefused(
      "Codex 未确认原对话加入同目录项目，本轮正文未发送。",
    );
  return next;
}

export async function nameThread(
  call: Call,
  threadId: string,
  cwd: string,
  title: string,
) {
  const name =
    "[" +
    (basename(cwd) || "Synapse") +
    "] " +
    title.replace(/\s+/g, " ").trim();
  try {
    await call("thread/name/set", { threadId, name });
  } catch (error) {
    if (!absent(error, "thread/name/set")) throw error;
  }
}
