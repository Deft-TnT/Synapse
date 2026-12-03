import { open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { canonical } from "./binding.ts";
import type { Data } from "./native-clients.ts";

// Only the bound session's first-level transcript, never its subagent logs.
export async function claudeEvidence(
  task: Data,
  root = join(
    process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    "projects",
  ),
): Promise<Data> {
  const id = task.executor.sessionId;
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) return {};
  const project = canonical(task.project);
  let found: Data = {};
  for (const dir of await readdir(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = await open(join(root, dir.name, id + ".jsonl")).catch(
      () => null,
    );
    if (!file) continue;
    try {
      for await (const line of file.readLines()) {
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          continue;
        }
        if (
          entry.sessionId !== id ||
          entry.type !== "assistant" ||
          entry.isSidechain ||
          entry.isApiErrorMessage ||
          !entry.cwd
        )
          continue;
        const at = Date.parse(entry.timestamp);
        const model = entry.message?.model;
        if (
          !Number.isFinite(at) ||
          at < task.started_at ||
          typeof model !== "string" ||
          !model ||
          model === "<synthetic>" ||
          at < (found.at ?? 0)
        )
          continue;
        if (canonical(entry.cwd) !== project) continue;
        found = {
          session_id: id,
          model,
          effort: entry.message?.output_config?.effort ?? entry.reasoningEffort,
          at,
          source: "Claude assistant transcript",
        };
      }
    } finally {
      await file.close();
    }
  }
  return found;
}
