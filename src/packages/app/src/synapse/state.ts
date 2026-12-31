import registry from "@agent-hud/protocol/synapse-agents.json" with { type: "json" };
import type { Session, Snapshot, IslandEvent } from "@agent-hud/protocol";

export const agents = registry;
export const unknown = "暂不可用";
export type Theme = "light" | "dark" | "system";
export type Point = { x: number; y: number };
export interface Preferences {
  theme: Theme;
  bar: boolean;
  visible: string[];
  topmost: boolean;
  opacity: number;
  privateNotices: boolean;
  notify: boolean;
  quietNight: boolean;
  timeout: number;
  anchor: Point | null;
}
export const defaults: Preferences = {
  theme: "system",
  bar: true,
  visible: agents.map((a) => a.id),
  topmost: true,
  opacity: 90,
  privateNotices: false,
  notify: true,
  quietNight: false,
  timeout: 6,
  anchor: null,
};
export const key = "synapse.desktop.v1.";
export function preferences(storage: Pick<Storage, "getItem">): Preferences {
  const get = (k: keyof Preferences) => {
    try {
      return JSON.parse(storage.getItem(key + k) ?? "null");
    } catch {
      return null;
    }
  };
  const ids = get("visible"),
    theme = get("theme"),
    anchor = get("anchor");
  const flag = (k: keyof Preferences) =>
    typeof get(k) === "boolean" ? get(k) : defaults[k];
  const number = (k: "opacity" | "timeout", min: number, max: number) => {
    const n = get(k);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : defaults[k];
  };
  return {
    theme: ["light", "dark", "system"].includes(theme) ? theme : "system",
    bar: flag("bar"),
    privateNotices: flag("privateNotices"),
    notify: flag("notify"),
    quietNight: flag("quietNight"),
    topmost: flag("topmost"),
    visible: Array.isArray(ids)
      ? agents.filter((a) => ids.includes(a.id)).map((a) => a.id)
      : defaults.visible,
    opacity: number("opacity", 55, 100),
    timeout: number("timeout", 2, 30),
    anchor:
      anchor && Number.isInteger(anchor.x) && Number.isInteger(anchor.y)
        ? anchor
        : null,
  };
}
export const monitoredAgents = (s: Snapshot | null) =>
  agents.filter((a) => s?.providers.some((p) => p.id === a.id && p.enabled));
export const shownAgents = (p: Preferences) =>
  p.bar ? agents.filter((a) => p.visible.includes(a.id)) : [];
export const resolveTheme = (t: Theme, dark: boolean) =>
  t === "system" ? (dark ? "dark" : "light") : t;
const date = (s?: string | null) => (s ? Date.parse(s) : NaN);
export function duration(start?: string | null, end?: string | null) {
  const ms = date(end) - date(start);
  if (!Number.isFinite(ms) || ms < 0) return unknown;
  const s = Math.floor(ms / 1000);
  return s >= 86400
    ? Math.floor(s / 86400) + "天 " + Math.floor((s % 86400) / 3600) + "时"
    : s >= 3600
      ? Math.floor(s / 3600) + "时 " + Math.floor((s % 3600) / 60) + "分"
      : Math.floor(s / 60) + "分 " + String(s % 60).padStart(2, "0") + "秒";
}
export const stamp = (s?: string | null) =>
  Number.isFinite(date(s))
    ? new Date(s!).toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : unknown;
export const project = (s?: Session) => s?.project || s?.cwd || unknown;
export const taskKey = (s: Session) =>
  JSON.stringify([
    s.source,
    s.id,
    s.liveFacts?.turnId ||
      s.liveFacts?.turnStartedAt ||
      s.turnCount ||
      "session",
  ]);
export function turns(snapshot: Snapshot | null, id: string) {
  const rows = new Map<string, Session>();
  for (const row of snapshot?.sessions ?? []) {
    if (row.source !== id) continue;
    const k = taskKey(row),
      old = rows.get(k);
    if (
      !old ||
      (date(row.liveFacts?.observedAt ?? row.updatedAt) || 0) >=
        (date(old.liveFacts?.observedAt ?? old.updatedAt) || 0)
    )
      rows.set(k, row);
  }
  return [...rows.values()].sort((a, b) =>
    (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
  );
}
export const needsInput = (r: Session) =>
  !r.liveFacts?.outcome &&
  (r.state === "waiting" || !!r.liveFacts?.requests?.length);
export const isLive = (r: Session) =>
  !r.liveFacts?.outcome && (r.state === "running" || needsInput(r));
export function tasks(snapshot: Snapshot | null, id: string) {
  return turns(snapshot, id)
    .filter(isLive)
    .sort((a, b) => Number(needsInput(b)) - Number(needsInput(a)));
}
export function status(s: Snapshot | null, id: string) {
  const p = s?.providers.find((p) => p.id === id),
    rows = tasks(s, id);
  if (!p) return ["unknown", unknown];
  if (!p.enabled) return ["off", "后台已停用"];
  if (rows.some(needsInput)) return ["waiting", "等待处理"];
  if (rows.length) return ["running", "执行中"];
  if (!p.detected) return ["off", "未检测到"];
  const latest = s?.sessions
    .filter((r) => r.source === id)
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0];
  if (latest?.liveFacts?.outcome === "failed")
    return ["failed", "最近执行失败"];
  if (latest?.state === "unverified" || p.dataStatus === "detection-only")
    return ["unknown", "状态未知"];
  return latest ? ["idle", "空闲"] : ["unknown", "已检测到"];
}
const timeOf = (value?: string | null) => Date.parse(value ?? "") || 0;
export function readings(s: Snapshot | null, id: string) {
  const accounts =
    s?.accounts?.filter(
      (a) => a.provider.toLowerCase() === id && a.current !== false,
    ) ?? [];
  const account = accounts.sort(
    (a, b) =>
      Number(b.source === "codex_app_server") -
        Number(a.source === "codex_app_server") ||
      timeOf(b.checkedAt) - timeOf(a.checkedAt),
  )[0];
  const aliases: Record<string, string> = {
    openai: "codex",
    chatgpt: "codex",
    anthropic: "claude",
    "claude code": "claude",
    "deepseek harness": "deepseek",
  };
  const vendor = (v: string) =>
    (aliases[v.toLowerCase()] ?? v.toLowerCase()) === id;
  const candidates =
    s?.quotas.filter((q) =>
      account
        ? q.accountId === account.id || (!q.accountId && vendor(q.vendor))
        : vendor(q.vendor),
    ) ?? [];
  const newest = candidates.sort(
    (a, b) =>
      timeOf(b.observedAt) - timeOf(a.observedAt) ||
      Number(!!b.allModels) - Number(!!a.allModels),
  );
  const owner = account?.id ?? newest[0]?.accountId;
  const rows = newest.filter(
    (q) =>
      q.accountId === owner ||
      (!q.accountId && accounts.length <= 1 && (!owner || !!account)),
  );
  const quotas = [18000, 604800].flatMap((seconds) => {
    const matching = rows.filter((q) =>
      q.windowDurationSeconds
        ? q.windowDurationSeconds === seconds
        : (seconds === 18000
            ? /\b5\s*(h|hours?)\b|5\s*小时/i
            : /\bweekly\b|\b7\s*(d|days?)\b|周额度/i
          ).test(q.name),
    );
    const q =
      matching.find(
        (q) => q.usedPercent != null && Number.isFinite(q.usedPercent),
      ) ?? matching[0];
    return q
      ? [{ ...q, name: seconds === 18000 ? "5 小时额度" : "周额度" }]
      : [];
  });
  const bills =
    s?.billing.filter((b) =>
      account
        ? b.accountId === account.id ||
          (!b.accountId && accounts.length === 1 && vendor(b.vendor))
        : vendor(b.vendor),
    ) ?? [];
  const balanceOwner = account?.id ?? bills[0]?.accountId;
  return {
    quotas,
    balances: bills.filter(
      (b) =>
        b.accountId === balanceOwner || (!b.accountId && accounts.length === 1),
    ),
    accounts: account ? [account] : [],
  };
}

export function resetText(q: Snapshot["quotas"][number], now: number) {
  const end = timeOf(q.resetAt);
  if (!end) return unknown;
  if (end <= now)
    return q.source === "codex_session" || q.source === "claude_record"
      ? "已到刷新时间，下次对话后自动同步"
      : q.source === "antigravity_cli"
        ? "已到刷新时间，等待 agy CLI 上报"
        : "已到刷新时间，等待最新读数";
  return duration(new Date(now).toISOString(), q.resetAt);
}

export type Completion = Pick<
  IslandEvent,
  "id" | "source" | "sessionId" | "turnId" | "at" | "startedAt" | "title"
> & { outcome: string; project?: string; hideDetails?: boolean };
export function completions(s: Snapshot): Completion[] {
  const batch = new Map<string, Completion>();
  const add = (row: Completion) => {
    if (agents.some((a) => a.id === row.source))
      batch.set(
        JSON.stringify([
          row.source,
          row.sessionId,
          row.turnId || row.startedAt || row.at,
        ]),
        row,
      );
  };
  for (const e of s.islandEvents?.items ?? [])
    if (e.kind === "completion") {
      const session = s.sessions.find(
        (r) => r.id === e.sessionId && r.source === e.source,
      );
      add({
        ...e,
        outcome: e.outcome ?? "completed",
        project: project(session),
        title: session?.title || e.title,
      });
    }
  for (const r of s.sessions) {
    const l = r.liveFacts;
    if (l?.outcome && l.endedAt)
      add({
        id: taskKey(r),
        source: r.source,
        sessionId: r.id,
        turnId: l.turnId ?? undefined,
        at: l.endedAt,
        startedAt: l.turnStartedAt,
        title: r.title,
        project: project(r),
        outcome: l.outcome,
      });
  }
  return [...batch.values()].sort((a, b) => date(a.at) - date(b.at));
}
export const completionKey = (c: Completion) =>
  JSON.stringify([c.source, c.sessionId, c.turnId || c.startedAt || c.at]);
