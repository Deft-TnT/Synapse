import type { Receipt } from "./task-feed";
import type { NativeUsage } from "./task-details";
import { localFolder, lightModels, type Catalog } from "./relay.ts";
import { taskResult } from "./task-result.ts";
import { summary } from "./privacy.ts";
import type { Snapshot } from "@agent-hud/protocol";

export const audience = ["codex", "antigravity", "deepseek"] as const;
export type Target = (typeof audience)[number];
export type Launch = { path: string; previous?: Receipt; target?: Target };
export type Inspection = {
  project: string;
  session?: string;
  configured: boolean;
  skill: boolean;
  connection?: number;
  indexed?: boolean;
  catalog: Catalog;
};
export const topic = (r: Receipt) =>
  summary(r.to.title || r.task?.task || "未命名任务");
export const folderKey = (path?: string | null) =>
  localFolder(path)
    ? path.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase()
    : "";
export const shortPath = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).at(-1) || "未归属项目";
export function projects(rows: Receipt[], s: Snapshot | null) {
  const seen = new Map<string, string>();
  const add = (p?: string | null) => {
    if (p && folderKey(p) && !seen.has(folderKey(p))) seen.set(folderKey(p), p);
  };
  rows.forEach((r) => add(r.project));
  for (const r of s?.sessions ?? []) {
    if (s?.providers.some((p) => p.id === r.source && p.enabled))
      add(localFolder(r.cwd) ? r.cwd : r.project);
  }
  return [...seen.values()];
}

export function choices(id: Target, catalog: Catalog) {
  if (id !== "deepseek") return lightModels(catalog);
  return catalog.models.flatMap((m) => {
    const effort = ["off", "disabled", "none", "minimal", "low"].find((e) =>
      m.efforts?.includes(e),
    );
    if (!effort) return [];
    return [{ model: m.id, effort }];
  });
}
export const isIssue = (r: Receipt) =>
  [
    "FAILED",
    "PAUSED",
    "DELIVERY_UNCERTAIN",
    "REVISION_REQUIRED",
    "QUOTA_EXHAUSTED",
    "WAITING_APPROVAL",
    "AWAITING_RECEIVER",
    "CLIENT_OFFLINE",
    "REJECTED",
    "EXPIRED",
  ].includes(r.state);
export const isClosed = (r: Receipt) =>
  [
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "WITHDRAWN",
    "CONFIRMED",
    "DELIVERED",
    "REJECTED",
    "EXPIRED",
  ].includes(r.state);
export type Cursor = { seq: number; at: number };
export const isNew = (r: Receipt, seen: Cursor) =>
  r.task?.event_seq != null ? r.task.event_seq > seen.seq : r.at > seen.at;
export function awayRows(rows: Receipt[], seen: Cursor) {
  return rows
    .filter((r) => isNew(r, seen) || !isClosed(r))
    .sort((a, b) => Number(isIssue(b)) - Number(isIssue(a)) || b.at - a.at);
}
export const nextCursor = (rows: Receipt[], previous: Cursor) =>
  rows.reduce(
    (m, r) => ({
      seq: Math.max(m.seq, r.task?.event_seq ?? 0),
      at: Math.max(m.at, r.at || 0),
    }),
    previous,
  );

export function reportReady(r: Receipt) {
  const t = r.task;
  return !!(
    t?.report &&
    t.receipt?.session_id &&
    t.receipt.session_id === r.to.sessionId &&
    !["REVISING", "QUEUED", "PREPARING_PROJECT"].includes(r.state)
  );
}
export function proof(r: Receipt) {
  const t = r.task;
  const accepted = !!(
    t?.receipt?.session_id && r.to.sessionId === t.receipt.session_id
  );
  const refused =
    t?.body_sent === false ||
    r.state === "AWAITING_RECEIVER" ||
    r.state === "PLANNING" ||
    r.state === "QUEUED";
  const local = reportReady(r),
    desk = r.from.client === "synapse";
  const ack = t?.wake_status === "RECEIVED" || !!t?.audit;
  return [
    {
      ok: accepted,
      label: accepted
        ? "已收到执行会话回执"
        : refused
          ? "任务正文尚未发送"
          : "正文送达待核实",
    },
    { ok: local, label: local ? "原报告已保存到本机" : "尚未核实本轮报告" },
    {
      ok: desk ? local : ack,
      label: desk
        ? "工作台直收，无需转述"
        : ack
          ? "已收到接收方回执"
          : t?.wake_status === "QUEUED"
            ? "已排入回传队列"
            : "原对话收到与否尚未确认",
    },
  ];
}
// Preserve case and interior whitespace. Code snippets can differ by a single character.
export function savedAnswer(
  rows: Receipt[],
  project: string,
  target: Target,
  question: string,
) {
  const key = folderKey(project),
    text = question.trim();
  if (!key || !text) return;
  return rows.find(
    (r) =>
      folderKey(r.project) === key &&
      r.to.client === target &&
      r.state === "COMPLETED" &&
      r.from.client === "synapse" &&
      reportReady(r) &&
      r.task?.task?.trim() === text,
  );
}
export function localMatches(rows: Receipt[], query: string) {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => {
    if (!q) return true;
    const { work, flags, tests } = taskResult(r.task?.report, r.task?.audit);
    return [
      r.id,
      r.project,
      topic(r),
      work,
      tests,
      ...flags.map((v) => v.label + " " + v.detail),
    ].some((s) => s?.toLowerCase().includes(q));
  });
}

function valid(u?: NativeUsage) {
  return (
    !!u &&
    [u.input, u.output, u.input + u.output].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    u.input + u.output > 0 &&
    (u.cached == null ||
      (Number.isSafeInteger(u.cached) && u.cached >= 0 && u.cached <= u.input))
  );
}
export type UsageLine = {
  r: Receipt;
  usage?: NativeUsage;
  round: number;
  overhead?: number;
};
export function tally(rows: Receipt[]) {
  const keys = new Map<string, UsageLine>(),
    lines: UsageLine[] = [];
  let input = 0,
    output = 0,
    cached = 0,
    cacheKnown = 0,
    known = 0,
    overhead = 0;
  for (const r of rows) {
    const t = r.task;
    if (!t) continue;
    const entries = [
      ...(t.rounds || []),
      { model: t.evidence, round: r.pass - 1, handoff_chars: t.handoff_chars },
    ];
    for (const e of entries) {
      const native = e.model?.turn_id;
      const latest = e.round === r.pass - 1;
      const matched =
        !!r.to.sessionId &&
        (!latest || t.receipt?.session_id === r.to.sessionId) &&
        (r.to.client !== "codex" ||
          (!!native && (!latest || t.receipt?.turn_id === native)));
      const key =
        matched && native
          ? JSON.stringify([r.to.client, r.to.sessionId, native])
          : r.id + "#" + e.round;
      const u = matched && valid(e.model?.usage) ? e.model?.usage : undefined;
      const old = keys.get(key);
      if (old && (!u || old.usage)) continue;
      if (u) {
        known++;
        input += u.input;
        output += u.output;
        if (u.cached != null) {
          cached += u.cached;
          cacheKnown++;
        }
      }
      if (old) {
        old.usage = u;
        continue;
      }
      const extra =
        Number.isSafeInteger(e.handoff_chars) && (e.handoff_chars ?? -1) >= 0
          ? e.handoff_chars
          : undefined;
      overhead += extra ?? 0;
      const line = { r, usage: u, round: e.round, overhead: extra };
      keys.set(key, line);
      lines.push(line);
    }
  }
  return {
    lines,
    input,
    output,
    total: input + output,
    cached,
    known,
    cacheKnown,
    overhead,
  };
}
export function recentUsage(rows: Receipt[], now = Date.now()) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  const today = rows.filter(
    (r) =>
      (r.task?.created_at ?? r.at) >= date.getTime() &&
      r.task?.body_sent !== false,
  );
  return {
    ...tally(today),
    direct: today.filter((r) => r.from.client === "synapse").length,
  };
}
