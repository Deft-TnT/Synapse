import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
const run = promisify(execFile);
const localPath = (value: string) =>
  isAbsolute(value) &&
  (process.platform !== "win32" || /^[a-z]:[\\/]/i.test(value));
// Windows can search cwd before PATH. A repository's agy.exe must never
// become our client, even if the desktop was launched from that directory.
export function agyProgram(
  env = process.env,
  windows = process.platform === "win32",
) {
  if (env.SYNAPSE_AGY_INVALID)
    throw Object.assign(Error("agy path unavailable"), { code: "AGY_PATH" });
  const configured = env.SYNAPSE_AGY_BIN;
  if (configured) {
    if (localPath(configured)) return configured;
    throw Object.assign(Error("agy path unavailable"), { code: "AGY_PATH" });
  }
  if (!windows) return "agy";
  const folders = [
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "agy", "bin")] : []),
    ...(env.USERPROFILE ? [join(env.USERPROFILE, ".local", "bin")] : []),
    ...(env.PATH || env.Path || "").split(delimiter),
  ];
  const path = installedExe(folders, "agy.exe");
  if (path) return path;
  throw Object.assign(Error("未检测到 Antigravity CLI（agy）"), {
    code: "ENOENT",
  });
}
function installedExe(folders: string[], name: string) {
  for (const folder of folders) {
    if (!folder || !localPath(folder)) continue;
    const exe = join(folder, name);
    try {
      if (statSync(exe).isFile()) return exe;
    } catch {
      /* PATH may include absent tools. */
    }
  }
}
export function codexProgram(
  env = process.env,
  windows = process.platform === "win32",
) {
  const configured = env.SYNAPSE_CODEX_BIN;
  if (!windows) return configured || "codex";
  if (configured && localPath(configured)) return configured;
  const exe =
    !configured &&
    installedExe((env.PATH || env.Path || "").split(delimiter), "codex.exe");
  if (exe) return exe;
  throw Object.assign(
    Error("未找到可用的 Codex CLI，请检查桌面版安装或命令行路径。"),
    { code: "ENOENT" },
  );
}
export const program = (name: string) =>
  name === "codex"
    ? codexProgram()
    : name === "claude"
      ? process.env.SYNAPSE_CLAUDE_BIN || "claude"
      : agyProgram();
export function environment(agent?: string) {
  const env = { ...process.env };
  const proxy = env.SYNAPSE_AGY_PROXY;
  delete env.SYNAPSE_AGY_PROXY;
  delete env.SYNAPSE_AGY_INVALID;
  if (agent === "antigravity") {
    env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
    if (
      proxy &&
      !env.HTTPS_PROXY &&
      !env.https_proxy &&
      !env.ALL_PROXY &&
      !env.all_proxy
    )
      env.HTTPS_PROXY = proxy;
  }
  for (const key of Object.keys(env))
    if (
      /^(SYNAPSE_(CALLER|CREDENTIAL|LAUNCHER)|AGENTHUD_MCP_CLIENT|CODEX_THREAD_ID|CLAUDE_CODE_SESSION_ID|ANTIGRAVITY_(CONVERSATION_ID|CSRF_TOKEN|LS_ADDRESS|PROJECT_ID))$/.test(
        key,
      )
    )
      delete env[key];
  return env;
}
// Older releases could interfere with unrelated in-progress conversations.
// Check the installed tool before even asking for a model or usage list.
export function agyCompatible(version: string, resume = false) {
  const match = /^(?:agy\s+)?v?(\d+)\.(\d+)\.(\d+)\b/i.exec(version.trim());
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  const [min, fix] = resume ? [6, 5] : [5, 24];
  return (
    major > 1 ||
    (major === 1 && (minor > min || (minor === min && patch >= fix)))
  );
}
export async function checkedAgy(resume = false) {
  const exe = agyProgram();
  const result = await run(exe, ["--version"], {
    env: environment("antigravity"),
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 8192,
  });
  if (!agyCompatible(result.stdout, resume)) {
    throw Object.assign(Error("请升级官方 agy CLI 后再试。"), {
      code: "AGY_VERSION",
    });
  }
  return exe;
}
export async function command(agent: string, args: string[], cwd?: string) {
  const exe = agent === "antigravity" ? await checkedAgy() : program(agent);
  return (
    await run(exe, args, {
      cwd,
      env: environment(agent),
      windowsHide: true,
      timeout: agent === "antigravity" ? 25000 : 8000,
      maxBuffer: 2 ** 20,
    })
  ).stdout;
}
