import { canonical } from "./binding.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import type { Data } from "./native-clients.ts";

const effortId = /-(none|low|medium|high|xhigh|max)$/;
const label = /\((none|low|medium|high|xhigh|max)\)$/i;

export function agyModels(output: string) {
  const models = new Map<string, { id: string; efforts?: string[] }>();
  for (const line of output.split(/\r?\n/)) {
    const [, id, name] =
      /^([a-z0-9][\w./:-]*)(?:\s+(.+))?$/.exec(line.trim()) ?? [];
    if (
      !id ||
      /^(error|warning|model|loading|fetching|available)(?:[:.]|$)/.test(id) ||
      !/^[a-z0-9][\w./:-]{0,158}[a-z0-9]$/.test(id) ||
      (!/[./-]/.test(id) && !line.includes("\t"))
    )
      continue;
    const level = effortId.exec(id)?.[1];
    const displayed = label.exec(name ?? "")?.[1].toLowerCase();
    if (level && displayed && level !== displayed) continue;
    models.set(id, level ? { id, efforts: [level] } : { id });
  }
  return [...models.values()];
}

export function agyNotice(error: unknown) {
  const e = error as NodeJS.ErrnoException & {
    killed?: boolean;
    stderr?: string;
  };
  if (e?.code === "AGY_PATH")
    return "已配置的 agy.exe 不可用，请在「设置 → 额度更新」中重新选择路径。";
  if (e?.code === "AGY_VERSION")
    return "当前 agy 版本过旧或无法识别。为避免干扰运行中的会话，请升级官方 CLI 后再试。";
  if (e?.code === "ENOENT")
    return "未检测到 Antigravity CLI（agy）。请安装官方 CLI 并重启 Synapse。桌面版可发起协作，接收新任务需要 CLI 或授权服务。";
  const msg = String(e?.stderr || e?.message || "");
  if (
    e?.killed ||
    /timeout|timed out|deadline exceeded|unreachable|connection|network|proxy/i.test(
      msg,
    )
  )
    return "连接 Antigravity 超时或网络不可达。请检查网络和代理，确认终端能运行 agy models 后重试。";
  if (/sign.?in|login|unauthenticated|authenticat/i.test(msg))
    return "Antigravity CLI 尚未登录，请在终端运行 agy 登录后重试。";
  return "无法读取 Antigravity CLI 数据，请在终端检查 agy 版本、登录与网络连接。";
}

export class AgyRefused extends DeliveryRefused {}
export function agyReceipt(init: Data, cwd: string, request: Data = {}) {
  if (typeof init?.cwd !== "string" || canonical(init.cwd) !== canonical(cwd))
    throw Error("Antigravity CLI 未确认指定项目目录，请核对后再处理此任务");
  const model = init.model;
  if (request.model && request.model !== model)
    throw new AgyRefused("反重力未确认指定模型，未传入任务正文。");
  if (request.effort && effortId.exec(model ?? "")?.[1] !== request.effort)
    throw new AgyRefused("反重力未确认指定推理等级，未传入任务正文。");
  if (typeof model !== "string" || !/^[\w][\w./:-]{0,159}$/.test(model))
    return {};
  // Keep the CLI's native ID, never substitute the requested settings.
  return { accepted_model: model, cli_cwd: canonical(init.cwd) };
}

// This is only consulted for a submit_result call with native MCP metadata.
// A CLI init by itself proves acceptance, not that the agent ran.
export function agyEvidence(task: Data, callerSession?: string) {
  const r = task.receipt;
  if (
    !r ||
    r.route !== "cli" ||
    !callerSession ||
    r.session_id !== callerSession ||
    r.session_id !== task.executor.sessionId ||
    task.executor.client !== "antigravity" ||
    !r.cli_cwd ||
    r.cli_cwd !== task.project ||
    typeof r.accepted_model !== "string"
  )
    return {};
  const model = r.accepted_model;
  return {
    model,
    effort: effortId.exec(model)?.[1],
    source: "agy init.model + native MCP submit_result",
    session_id: r.session_id,
  };
}

// Only signed-in quota fields, never the free-form response, raw diagnostics,
// identity or any conversation details. Keep separate pools separate.
export function agyUsage(text: string, observedAt = new Date().toISOString()) {
  const payload = JSON.parse(text);
  const groups = payload?.command?.data?.groups;
  if (
    payload?.status !== "SUCCESS" ||
    payload?.command?.name !== "usage" ||
    !Array.isArray(groups)
  )
    throw Error("agy usage unavailable");
  const pools = new Map<string, Data>();
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const b of group.buckets) {
      const match = /^(gemini|3p)-(weekly|5h)$/.exec(b?.id);
      const fraction = b?.remaining_fraction;
      if (
        !match ||
        (b.window && b.window !== match[2]) ||
        !Number.isFinite(fraction) ||
        fraction < 0 ||
        fraction > 1
      )
        continue;
      const reset =
        typeof b.reset_time === "string" ? Date.parse(b.reset_time) : NaN;
      pools.set(b.id, {
        id: "agy-" + b.id,
        pool: match[1],
        seconds: match[2] === "weekly" ? 604800 : 18000,
        remaining: Math.round(fraction * 1000) / 10,
        resetAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
      });
    }
  }
  const buckets = Array.from(pools.values());
  return {
    observedAt,
    buckets,
    ...(!buckets.length ? { notice: "当前账户未报告可用的周期额度。" } : {}),
  };
}
