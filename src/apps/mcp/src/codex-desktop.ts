import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { canonical, directory } from "./binding.ts";
import { environment } from "./client-process.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import {
  openProjectDb,
  sameDirectory,
  type ProjectGate,
} from "./project-gate.ts";
import type { Data } from "./native-clients.ts";

const mapKey = "app-server-project-id-by-legacy-project-id-by-host";
const unavailable =
  "无法确认 Codex 桌面项目，请打开 Codex 并在侧栏添加当前文件夹后重试。";
export type DesktopProject = { id: string; serverIds: string[]; name?: string };

// These are two project preferences, not a writable desktop API. Never change
// trust, assignments or the client's database. Ignore unrelated roots/hosts.
export function matchDesktop(rows: Data[], cwd: string): DesktopProject | null {
  const key = canonical(cwd);
  const entries = Object.fromEntries(
    rows.map((r) => [r.key, JSON.parse(r.value)]),
  );
  const projects = entries["local-projects"];
  if (projects === undefined) return null;
  if (!projects || typeof projects !== "object" || Array.isArray(projects))
    throw new DeliveryRefused(unavailable);
  const found = Object.entries<Data>(projects).filter(
    ([id, p]) =>
      id &&
      p?.id === id &&
      Array.isArray(p.rootPaths) &&
      p.rootPaths.some((root: string) => sameDirectory(root, key)),
  );
  if (!found.length) return null;
  if (found.length !== 1)
    throw new DeliveryRefused(
      "Codex 侧栏有多个项目使用同一工作目录，请保留唯一关联后重试。",
    );
  const [id, project] = found[0];
  const ids = Object.values<Data>(entries[mapKey] ?? {})
    .map((host) => host?.[id])
    .filter((v): v is string => typeof v === "string" && !!v);
  return {
    id,
    serverIds: [...new Set(ids)],
    name: typeof project.name === "string" ? project.name : undefined,
  };
}

export async function desktopProject(
  cwd: string,
  home = process.env.CODEX_HOME || join(homedir(), ".codex"),
) {
  if (!isAbsolute(home)) throw new DeliveryRefused(unavailable);
  const file = join(home, ".codex-global-state.sqlite");
  if (!existsSync(file)) return undefined;
  try {
    const db = await openProjectDb(file, true);
    try {
      const rows = db
        .prepare(
          "SELECT key,value FROM settings WHERE scope='global' AND key IN (?,?)",
        )
        .all("local-projects", mapKey);
      return matchDesktop(rows, cwd);
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof DeliveryRefused) throw error;
    throw new DeliveryRefused(unavailable);
  }
}
export function newFolderLink(cwd: string) {
  return "codex://threads/new?path=" + encodeURIComponent(directory(cwd));
}

async function requestFolder(cwd: string) {
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw new DeliveryRefused(unavailable);
  const child = spawn(join(system, "explorer.exe"), [newFolderLink(cwd)], {
    env: environment(),
    windowsHide: true,
    stdio: "ignore",
    detached: true,
  });
  return new Promise<void>((resolve, reject) => {
    child.once("error", () => reject(new DeliveryRefused(unavailable)));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export async function ensureDesktop(
  cwd: string,
  gate: ProjectGate,
  read = desktopProject,
  launch = requestFolder,
  wait = 60_000,
  interval = 600,
) {
  const initial = await read(cwd);
  if (initial === undefined || initial?.serverIds.length) return initial;
  await gate.check?.();
  if (!initial) await launch(cwd);
  const end = Date.now() + wait;
  let nextCheck = Date.now() + 4000;
  while (Date.now() < end) {
    await pause(Math.min(interval, end - Date.now()));
    if (Date.now() >= nextCheck) {
      await gate.check?.();
      nextCheck = Date.now() + 4000;
    }
    const current = await read(cwd);
    if (current?.serverIds.length) return current;
  }
  throw new DeliveryRefused(
    "Codex 尚未确认此项目。请在桌面端信任并添加该文件夹，再重新派发。未创建独立对话，未发送任务正文。",
  );
}
