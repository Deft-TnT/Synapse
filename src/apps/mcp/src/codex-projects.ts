import { createHash } from "node:crypto";
import { basename, isAbsolute, relative } from "node:path";
import { canonical, directory } from "./binding.ts";
import { CodexRpcError } from "./codex-server.ts";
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
): Promise<string | undefined> {
  let cursor: string | null = null;
  const visited = new Set<string>();
  const key = canonical(cwd);
  const matches = new Map<string, number>();
  const name = basename(directory(cwd)) || "Synapse";
  try {
    do {
      const page = await call("project/list", { cursor, limit: 100 });
      if (!Array.isArray(page?.data))
        throw Error("Codex project/list returned no project catalog");
      for (const project of page.data) {
        if (typeof project?.id !== "string" || !Array.isArray(project.roots))
          continue;
        for (const root of project.roots) {
          let projectRoot: string;
          try {
            projectRoot = canonical(root.path);
          } catch {
            continue;
          }
          const tail = relative(projectRoot, key);
          if (
            tail === ".." ||
            tail.startsWith(
              ".." + (process.platform === "win32" ? "\\" : "/"),
            ) ||
            isAbsolute(tail)
          )
            continue;
          matches.set(
            project.id,
            Math.max(matches.get(project.id) ?? 0, projectRoot.length),
          );
        }
      }
      cursor = page.nextCursor ?? null;
      if (cursor && (visited.size >= 99 || visited.has(cursor)))
        throw Error("Codex project catalog pagination did not finish");
      if (cursor) visited.add(cursor);
    } while (cursor);
  } catch (error) {
    if (absent(error, "project/list")) return undefined;
    throw error;
  }
  const deepest = Math.max(...matches.values());
  const covering = [...matches].filter(([, depth]) => depth === deepest);
  if (covering.length > 1)
    throw Error("多个 Codex 项目覆盖同一目录，请在 Codex 中解除重复项目关联");
  if (covering.length === 1) return covering[0][0];
  try {
    const made = await call("project/create", {
      name,
      roots: [{ path: cwd }],
      idempotencyKey:
        "synapse-" + createHash("sha256").update(key).digest("hex"),
    });
    if (
      typeof made.project?.id !== "string" ||
      !made.project.id ||
      !made.project.roots?.some((root: Data) => canonical(root.path) === key)
    )
      throw Error("Codex did not confirm the new project directory");
    return made.project.id as string;
  } catch (error) {
    if (absent(error, "project/create")) return undefined;
    throw error;
  }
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
