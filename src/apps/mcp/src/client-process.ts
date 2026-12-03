import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
export const program = (name: string) =>
  name === "codex"
    ? process.env.SYNAPSE_CODEX_BIN || "codex"
    : name === "claude"
      ? process.env.SYNAPSE_CLAUDE_BIN || "claude"
      : "agy";
export function environment() {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(SYNAPSE_(CALLER|CREDENTIAL|LAUNCHER)|AGENTHUD_MCP_CLIENT|CODEX_THREAD_ID|CLAUDE_CODE_SESSION_ID|ANTIGRAVITY_(CONVERSATION_ID|CSRF_TOKEN|LS_ADDRESS|PROJECT_ID))$/.test(
        key,
      )
    )
      delete env[key];
  return env;
}
export async function command(agent: string, args: string[], cwd?: string) {
  return (
    await run(program(agent), args, {
      cwd,
      env: environment(),
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 2 ** 20,
    })
  ).stdout;
}
