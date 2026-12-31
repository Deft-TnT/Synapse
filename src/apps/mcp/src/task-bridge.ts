import { claudeEvidence } from "./claude-evidence.ts";
import { agyEvidence, agyModels, agyNotice } from "./agy.ts";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { launchedBy } from "./host-tools.ts";
import { engine } from "./reply.ts";
import { canonical } from "./binding.ts";
import {
  codexCatalog,
  codexEvidence,
  command,
  type Data,
} from "./native-clients.ts";
export const installed = process.env.SYNAPSE_CALLER;
export function control(
  action: string,
  actor?: Data,
  params: Data = {},
  target?: string,
): Promise<Data> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.env.AGENTHUD_ENGINE || "agent-hud-engine",
      ["--synapse-control"],
      { windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          reject(
            Error("Synapse task store unavailable: " + (err.code ?? "I/O")),
          );
          return;
        }
        try {
          const response = JSON.parse(stdout);
          if (response.error) throw Error(response.error);
          resolve(response.result);
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(
      JSON.stringify({
        action,
        agent: installed,
        token: process.env.SYNAPSE_CREDENTIAL,
        actor,
        params,
        target,
      }),
    );
  });
}
export function host(name: string, args: Data, actor?: Data, write = false) {
  return engine.request<Data>(
    "host_tool",
    {
      name,
      arguments: args,
      caller: actor
        ? { client: actor.client, sessionId: actor.sessionId, turnId: null }
        : null,
      parent: launchedBy,
      ...(write ? { call: randomUUID() } : {}),
    },
    write ? 150000 : 8000,
  );
}
export async function catalog(
  target: string,
  cwd: string,
  requireAgy = false,
  io = { command, host },
): Promise<Data> {
  if (target === "codex") return codexCatalog(cwd);
  if (target === "antigravity") {
    if (
      !requireAgy &&
      process.env.ANTIGRAVITY_LS_ADDRESS &&
      process.env.ANTIGRAVITY_CSRF_TOKEN &&
      process.env.ANTIGRAVITY_PROJECT_ID &&
      canonical(cwd) === canonical(process.cwd())
    )
      return {
        route: "service",
        models: ["flash_lite", "flash", "pro"].map((id) => ({ id })),
        explicitIds: true,
        default: "flash",
        source: "documented service tiers; account entitlement unknown",
      };
    let list: string;
    try {
      list = await io.command(target, ["models"], cwd);
    } catch (error) {
      return { models: [], unavailable: true, notice: agyNotice(error) };
    }
    const models = agyModels(list);
    if (!models.length)
      return {
        models,
        unavailable: true,
        notice: "agy 未返回可用模型，请检查登录状态和订阅权限。",
      };
    return {
      route: "cli",
      models,
      cliEfforts: ["low", "medium", "high", "xhigh", "max"],
      source: "agy models; effort is validated by CLI",
    };
  }
  let row;
  try {
    row = (await io.host("list_models", { client: target })).clients?.[0];
  } catch (error) {
    if (target !== "deepseek") throw error;
    return {
      models: [],
      unavailable: true,
      notice:
        "未能连接当前 Synapse 实例的协作投递服务。请确认已开启服务，稍候重新查询。",
    };
  }
  if (target === "deepseek" && !row?.models?.length) {
    const loading =
      Array.isArray(row?.models) ||
      /has not listed its models yet|模型目录尚未就绪/.test(row?.reason ?? "");
    return {
      models: [],
      unavailable: true,
      notice: loading
        ? "DSH 会话插件已在线，模型目录尚未就绪。Synapse 会自动重读，请稍后重新检查。若持续为空，请确认 DSH 已登录并选好模型。"
        : "未检测到运行中的 DeepSeek Harness 或会话插件。请安装并启用 Synapse 会话插件，打开 Harness 会话后重试。",
    };
  }
  if (!row?.models)
    throw Error(row?.reason || "Client model catalog unavailable");
  const result: Data = {
    models: row.models.map((v: Data) => ({
      id: v.id,
      efforts: v.supportedReasoningEfforts?.map((e: Data) => e.id),
    })),
    default: row.default,
    defaultEffort: row.defaultReasoningEffort,
  };
  if (target === "claude") {
    const help = await io.command("claude", ["--help"]);
    const line =
      help.match(/--effort[^\n]*(?:\r?\n[ \t]{8,}\([^\n]*\))?/)?.[0] ?? "";
    result.cliEfforts =
      line.match(/\b(low|medium|high|xhigh|max|ultra)\b/g) ?? [];
    result.explicitIds = true;
    result.source = "Claude aliases; entitlement checked by the CLI";
  }
  return result;
}
export const shrink = (t: Data) => {
  const { baseline_snapshot: _, submitted_snapshot: __, ...rest } = t;
  return rest;
};
export async function evidence(
  t: Data,
  row: Data | undefined,
  callerSession?: string,
) {
  if (t.receipt?.route === "visible") return {};
  if (t.executor.client === "antigravity" && t.receipt?.route === "cli")
    return agyEvidence(t, callerSession);
  if (t.executor.client === "claude")
    return claudeEvidence(t).catch(() => ({}));
  if (t.executor.client === "codex" && t.receipt)
    return codexEvidence(t.receipt, t.project).catch(() => ({}));
  if (
    t.executor.client === "deepseek" &&
    process.env.SYNAPSE_HARNESS_CHANNEL &&
    row?.model
  ) {
    try {
      const data = JSON.parse(
        await readFile(
          join(
            process.env.SYNAPSE_HARNESS_CHANNEL,
            "synapse",
            t.task_id + ".json",
          ),
          "utf8",
        ),
      );
      if (
        data.sessionId === t.executor.sessionId &&
        Date.parse(row.updatedAt) >= data.at &&
        data.at >= (t.round ? t.started_at : t.created_at)
      ) {
        const model = data.selected.provider + "/" + data.selected.model;
        if (row.model === model || row.model === data.selected.model)
          return {
            model,
            effort: data.selected.reasoningEffort,
            source: "session-only readback + logged model",
          };
      }
    } catch {
      /* Older plugin or an unavailable session readback. */
    }
  }
  if (
    !row ||
    !Number.isFinite(Date.parse(row.updatedAt)) ||
    Date.parse(row.updatedAt) < t.started_at ||
    !row.model
  )
    return {};
  return {
    model: row.model,
    effort: row.reasoningEffort ?? undefined,
    source: "client session metadata",
    session_id: t.executor.sessionId,
  };
}
export function redactError(error: unknown) {
  let message = String(error).replace(
    /(?:authorization|bearer|[\w-]*(?:api[_-]?key|token|credential|password))["']?\s*(?:[:=]\s*|\s+)["']?(?:bearer\s+)?[^\s"',;}\]]+|\b(?:sk[-_]|gh[pousr]_|github_pat_)[\w-]{12,}/gi,
    "[REDACTED]",
  );
  for (const [k, v] of Object.entries(process.env))
    if (
      v &&
      v.length >= 8 &&
      /(?:token|api_?key|credential|password)$/i.test(k)
    )
      message = message.replaceAll(v, "[REDACTED]");
  return message.replaceAll("Agent HUD", "Synapse");
}
