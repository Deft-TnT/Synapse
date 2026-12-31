import { defaultWaitMs, maxWaitMs } from "./task-wait.ts";
import { createHmac } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, normalize, parse, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Data } from "./native-clients.ts";

const windows = process.platform === "win32";
const normalPath = (p: string) =>
  windows ? p.replace(/^\\\\\?\\(?=[a-z]:[\\/])/i, "") : p;
export function directory(input: string) {
  const path = typeof input === "string" ? normalPath(input) : "";
  if (!isAbsolute(path) || (windows && !/^[a-z]:[\\/]/i.test(path)))
    throw Error("请提供本机项目的绝对目录");
  const root = normalPath(realpathSync.native(path));
  if (!statSync(root).isDirectory() || (windows && !/^[a-z]:[\\/]/i.test(root)))
    throw Error("项目路径必须是现有的本地目录");
  return root;
}
const pathKey = (p: string) => (windows ? p.toLowerCase() : p);
export const canonical = (input: string) => pathKey(directory(input));

function checkedProject(input: string) {
  const key = canonical(input);
  const spelling = normalize(normalPath(input));
  const untrailed =
    spelling === parse(spelling).root
      ? spelling
      : spelling.replace(windows ? /[\\/]+$/ : /\/+$/, "");
  if (key !== pathKey(untrailed))
    throw Error("请使用项目的实际目录路径，避免通过链接指向其他目录");
  return key;
}
export function workspaceRoots(roots: string[]) {
  const paths = new Set<string>();
  for (const uri of roots) {
    if (!uri.startsWith("file:")) continue;
    paths.add(canonical(fileURLToPath(uri)));
  }
  return paths;
}
export function sessionProject(row: Data): string | undefined {
  for (const field of [row.cwd, row.project]) {
    try {
      return canonical(field);
    } catch {
      /* Project labels can be relative. */
    }
  }
}
export function bare(client: string, id: string) {
  return id.replace(new RegExp("^" + client + ":"), "").replace(/:main$/, "");
}
export type WorkspaceHint = {
  project?: string;
  session?: string;
  connection?: string;
  awaiting?: boolean;
  continuation?: boolean;
};
function localWorkspace(roots: string[], cwd: string, hint?: string) {
  const paths = workspaceRoots(roots);
  if (hint) {
    const path = checkedProject(hint);
    if (paths.size && !paths.has(path))
      throw Error("项目路径与宿主 MCP 工作区不一致");
    return new Set([path]);
  }
  if (!paths.size) {
    const path = canonical(cwd);
    const excluded = [
      dirname(process.execPath),
      process.env.SystemRoot,
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
    ];
    if (
      excluded.some(
        (dir) =>
          dir &&
          (path === resolve(dir).toLowerCase() ||
            (process.platform === "win32" &&
              path.startsWith(resolve(dir).toLowerCase() + sep))),
      ) ||
      path === parse(path).root
    )
      throw Error("请提供当前工作区的绝对目录 project_path");
    paths.add(path);
  }
  return paths;
}
export function bind(
  client: string,
  roots: string[],
  cwd: string,
  sessions: Data[],
  named: Data | null,
  confirmed?: string,
  now = Date.now(),
  hint: WorkspaceHint = {},
) {
  if (named && named.client !== client)
    throw Error("Client metadata disagrees with installed caller identity");
  const exact = named?.sessionId && bare(client, named.sessionId);
  const advisory = hint.session && bare(client, hint.session);
  const rows = sessions
    .filter(
      (row) =>
        (row.source ?? row.client) === client &&
        !row.parentId &&
        typeof row.id === "string",
    )
    .map((row) => ({
      row,
      id: bare(client, row.id),
      project: sessionProject(row),
    }));
  const paths = workspaceRoots(roots);
  if (exact && hint.continuation && !paths.size && !hint.project) {
    for (const row of rows)
      if (row.id === exact && row.project) paths.add(row.project);
    if (paths.size > 1)
      throw Error("宿主会话有多个项目记录，请传入 project_path");
  }
  const projects =
    hint.project || !paths.size
      ? localWorkspace(roots, cwd, hint.project)
      : paths;
  if (exact && advisory && exact !== advisory)
    throw Error("会话提示与宿主身份不一致");
  const candidates: Data[] = [];
  let conflict = false;
  for (const { row, id, project } of rows) {
    if (!project) continue;
    if (!projects.has(project)) {
      if (id === (exact || advisory)) conflict = true;
      continue;
    }
    const age = now - Date.parse(row.updatedAt);
    if (
      !(hint.continuation && id === exact) &&
      (!Number.isFinite(age) || age < -60000 || age > 15 * 60000)
    )
      continue;
    if (!candidates.some((v) => v.sessionId === id && v.project === project))
      candidates.push({
        client,
        sessionId: id,
        project,
        updatedAt: row.updatedAt,
      });
  }
  if (conflict) throw Error("会话记录属于其他项目，请核对当前工作区");
  if (confirmed && exact && confirmed !== exact)
    throw Error("确认选择与宿主会话不一致");
  const selectedId = exact || confirmed;
  const match = selectedId
    ? candidates.filter((v) => v.sessionId === selectedId)
    : candidates;
  if (
    match.length === 1 &&
    (selectedId || !advisory || advisory === match[0].sessionId)
  ) {
    const { client, sessionId, project } = match[0];
    return {
      actor: {
        client,
        sessionId,
        project,
        binding: "active session + project + timestamp",
      },
    };
  }
  if (confirmed && (!match.length || (exact && confirmed !== exact)))
    throw Error("已确认会话与当前上下文不一致");
  if (candidates.length > 1 && !exact)
    return { candidates, reason: "请选择当前发起会话" };
  if (hint.awaiting && projects.size === 1 && hint.connection) {
    const project = [...projects][0];
    // An input hint must never become a native actor ID granting access to another task.
    const sessionId =
      exact ||
      "await-" +
        createHmac("sha256", hint.connection)
          .update(JSON.stringify([project, advisory || ""]))
          .digest("hex");
    return {
      actor: { client, project, sessionId, binding: "await-connection" },
    };
  }
  return {
    candidates: [],
    reason:
      "请提供当前项目的 project_path，未入索引的新会话请使用 wait_mode=await",
  };
}
export function requestedModel(asked: Data, defaults: Data) {
  const model =
    asked.model === "default" || !asked.model
      ? defaults.model || null
      : asked.model;
  const effort = asked.effort ?? defaults.effort ?? null;
  if (model && !/^[A-Za-z0-9][A-Za-z0-9_./:[\]-]{0,159}$/.test(model))
    throw Error("Invalid model ID");
  return { model, effort };
}
export function selectModel(catalog: Data, asked: Data, defaults: Data) {
  const { model, effort } = requestedModel(asked, defaults);
  const row = (catalog.models ?? []).find(
    (m: Data) => m.id === (model ?? catalog.default),
  );
  if (model && !row && !catalog.explicitIds)
    throw Error("Requested model unavailable in the client catalog");
  if (effort && !(row?.efforts ?? catalog.cliEfforts ?? []).includes(effort))
    throw Error("Requested effort unavailable for this model or entry point");
  return {
    model: model ?? (effort ? (catalog.default ?? null) : null),
    effort,
  };
}
export function returnMode(mode: string, canWake: boolean) {
  if (mode === "async" && !canWake)
    throw Error("External idle wake unavailable for this session; use await");
  return mode === "await" || !canWake ? "await" : "async";
}
export async function waitSegment(
  taskId: string,
  read: () => Promise<Data>,
  ms = defaultWaitMs,
  poll = 350,
) {
  const end = Date.now() + Math.min(maxWaitMs, Math.max(0, ms));
  for (;;) {
    // The database or native status reader may still be busy when the MCP segment ends.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, end - Date.now()));
    });
    const task = await Promise.race([read(), timeout]).finally(() =>
      clearTimeout(timer),
    );
    if (
      task &&
      ![
        "PLANNING",
        "QUEUED",
        "DISPATCHED",
        "AWAITING_RECEIVER",
        "EXECUTING",
        "REVISING",
      ].includes(task.state) &&
      !task.waiting_for_reviewer
    )
      return { status: task.state, task };
    if (!task || Date.now() >= end)
      return {
        status: "RUNNING",
        task_id: taskId,
        action_required: "call await_task_result",
      };
    await new Promise((r) => setTimeout(r, Math.min(poll, end - Date.now())));
  }
}
