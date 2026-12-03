import { catalog, control } from "./task-bridge.ts";
import { agentIds } from "./task-schemas.ts";
import type { Data } from "./native-clients.ts";
export async function discover(name: string, p: Data, snapshot: Data) {
  if (name === "list_agents")
    return {
      agents: snapshot.providers
        .filter((v: Data) => agentIds.includes(v.id) && v.enabled)
        .map((v: Data) => ({
          id: v.id,
          detected: v.detected,
          return:
            v.id === "claude" || v.id === "deepseek"
              ? "await or checked live plugin"
              : "await",
        })),
    };
  if (name === "get_agent_quota") {
    const accounts =
      snapshot.accounts?.filter(
        (v: Data) => v.provider?.toLowerCase() === p.target,
      ) ?? [];
    const vendors: Record<string, string> = {
      openai: "codex",
      chatgpt: "codex",
      anthropic: "claude",
      "claude code": "claude",
      "deepseek harness": "deepseek",
    };
    const quotas = (snapshot.quotas ?? []).filter(
      (v: Data) =>
        accounts.some((a: Data) => a.id === v.accountId) ||
        (vendors[v.vendor?.toLowerCase()] ?? v.vendor?.toLowerCase()) ===
          p.target,
    );
    return {
      accounts,
      quotas,
      availability: quotas.length ? "snapshot" : "暂不可用",
    };
  }
  if (name === "get_available_models") return catalog(p.target, process.cwd());
  if (name === "get_default_model") {
    const saved = await control("defaults", undefined, {}, p.target);
    const current = await catalog(p.target, process.cwd()).catch(
      () => ({}) as Data,
    );
    return {
      handoff: saved,
      client: {
        model: current.default ?? null,
        effort: current.defaultEffort ?? null,
      },
    };
  }
}
