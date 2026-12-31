import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgyRefused } from "./agy.ts";
import { canonical, workspaceRoots } from "./binding.ts";
import {
  openProjectDb,
  sameDirectory,
  type ProjectGate,
} from "./project-gate.ts";
import type { Data } from "./native-clients.ts";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const gemini = () => join(homedir(), ".gemini");
const mismatch =
  "反重力会话没有绑定到当前项目。请在反重力中核对本机项目目录后重新派发，本轮未发送任务正文。";
const invalid = "无法确认反重力本机项目，请检查官方 agy 版本与项目设置。";

function folders(home: string, id: string) {
  if (!uuid.test(id)) throw new AgyRefused(invalid);
  const path = join(home, "config", "projects", id + ".json");
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 2_000_000) throw new AgyRefused(invalid);
    const p = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    if (p.id !== id) throw new AgyRefused(invalid);
    const resources: Data[] = p.projectResources?.resources ?? [];
    return resources
      .map((r) => r?.folderUri)
      .filter(
        (uri): uri is string =>
          typeof uri === "string" && /^file:\/\/\//i.test(uri),
      );
  } catch {
    throw new AgyRefused(invalid);
  }
}

export function agyProject(cwd: string, home = gemini()) {
  const key = canonical(cwd);
  const found = new Set<string>();
  let paths: string[];
  try {
    paths = readdirSync(join(home, "config", "projects"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new AgyRefused(invalid);
  }
  for (const file of paths) {
    if (!file.endsWith(".json") || !uuid.test(file.slice(0, -5))) continue;
    const id = file.slice(0, -5);
    if (folders(home, id).some((uri) => sameDirectory(fileURLToPath(uri), key)))
      found.add(id);
  }
  if (found.size > 1)
    throw new AgyRefused(
      "多个反重力项目关联到同一个文件夹。请在反重力中确认唯一项目后再派发。",
    );
  return [...found][0] as string | undefined;
}

// A missing --project can still produce init with the requested cwd and
// exit code zero. Select only the project field of this one conversation.
// Never read a message body, token or sign-in store.
async function chatProject(
  session: string,
  home: string,
  surface: "antigravity-cli" | "antigravity",
) {
  if (!uuid.test(session)) return;
  const file = join(home, surface, "conversations", session + ".db");
  if (!existsSync(file)) return;
  try {
    const db = await openProjectDb(file, true);
    try {
      // The desktop and agy currently store a 36-byte project UUID in
      // length-delimited field 18. A UUID in the title is not project proof.
      const marker = Buffer.from([0x92, 1, 36]);
      const rows = db
        .prepare(
          "SELECT CAST(substr(data,pos+3,36) AS TEXT) AS id FROM (SELECT data,instr(data,?) AS pos FROM trajectory_metadata_blob) WHERE pos>0 LIMIT 2",
        )
        .all(marker);
      const id: unknown = rows[0]?.id;
      if (rows.length === 1 && typeof id === "string" && uuid.test(id))
        return id;
    } finally {
      db.close();
    }
  } catch {
    return;
  }
}

export async function agyHasProject(
  session: string,
  projectId: string,
  home = gemini(),
  surface: "antigravity-cli" | "antigravity" = "antigravity-cli",
) {
  return (
    uuid.test(projectId) &&
    (await chatProject(session, home, surface)) === projectId
  );
}

// A relay may inherit the installation directory. Use the project of the
// exact native desktop or CLI conversation, independently of project_path.
export async function desktopChatRoots(
  session: string,
  roots: string[],
  home = gemini(),
) {
  if (!uuid.test(session)) return roots;
  const surfaces = (["antigravity", "antigravity-cli"] as const).filter(
    (surface) =>
      existsSync(join(home, surface, "conversations", session + ".db")),
  );
  if (!surfaces.length) return roots;
  if (surfaces.length !== 1) throw new AgyRefused(mismatch);
  const id = await chatProject(session, home, surfaces[0]);
  if (!id) throw new AgyRefused(mismatch);
  const registered = folders(home, id);
  const host = workspaceRoots(roots);
  const shared = registered.filter((uri) => {
    try {
      const path = canonical(fileURLToPath(uri));
      return !host.size || host.has(path);
    } catch {
      return false;
    }
  });
  if (!shared.length) throw new AgyRefused(mismatch);
  return shared;
}

// The desktop MCP host can carry just a conversation id, with the launcher's
// cwd and no MCP roots. Match the *host-supplied* id, never a task argument.
export async function agyChatProof(
  cwd: string,
  session: string,
  home = gemini(),
  provided = process.env.ANTIGRAVITY_PROJECT_ID,
) {
  if (!uuid.test(session)) return false;
  const id = agyProject(cwd, home);
  if (!id || (provided && provided !== id)) return false;
  const surfaces = (["antigravity", "antigravity-cli"] as const).filter(
    (surface) =>
      existsSync(join(home, surface, "conversations", session + ".db")),
  );
  if (!surfaces.length) return provided === id;
  return surfaces.length === 1 && agyHasProject(session, id, home, surfaces[0]);
}

export async function prepareAgy(
  cwd: string,
  resume: string | undefined,
  gate: ProjectGate,
  home = gemini(),
) {
  const existing = agyProject(cwd, home);
  if (
    resume &&
    (!existing ||
      (gate.previousId && existing !== gate.previousId) ||
      !(await agyHasProject(resume, existing, home)))
  )
    throw new AgyRefused(mismatch);
  return {
    args: resume ? [] : existing ? ["--project", existing] : ["--new-project"],
    async confirm(session: string, init: Data) {
      const id = agyProject(cwd, home);
      const native = init?.project_id ?? init?.projectId;
      if (
        !id ||
        (existing && id !== existing) ||
        (native && native !== id) ||
        !(await agyHasProject(session, id, home))
      )
        throw new AgyRefused(mismatch);
      await gate.check?.();
      return { project_id: id, project_scope: "cli" };
    },
  };
}

export function serviceProject(cwd: string, home = gemini()) {
  const id = process.env.ANTIGRAVITY_PROJECT_ID;
  if (!id || !uuid.test(id) || agyProject(cwd, home) !== id)
    throw new AgyRefused(mismatch);
  return id;
}
