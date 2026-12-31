import type { Session, Snapshot } from "@agent-hud/protocol";
import {
  agents,
  isLive,
  monitoredAgents,
  needsInput,
  turns,
  unknown,
} from "./state.ts";
import { summary, sessionTitle } from "./privacy.ts";

export type Lane = "all" | "attention" | "running" | "recent";
export const lanes = {
  all: "全部",
  attention: "待处理",
  running: "执行中",
  recent: "最近会话",
} as const;
export const agentName = (id: string) =>
  agents.find((a) => a.id === id)?.name ?? id;
export const laneOf = (s: Session): Exclude<Lane, "all"> =>
  needsInput(s) ? "attention" : isLive(s) ? "running" : "recent";
const weight = { attention: 0, running: 1, recent: 2 };
const outcome = {
  completed: "已完成",
  interrupted: "已中断",
  failed: "执行失败",
  limited: "额度受限",
  closed: "已关闭",
};
const request = {
  permission: "等待授权",
  question: "等待回复",
  plan: "确认方案",
};
const work = {
  edit: "编辑文件",
  read: "读取文件",
  shell: "运行命令",
  command: "执行命令",
  agents: "协作中",
  question: "等待回复",
};

export function activity(s: Session) {
  const f = s.liveFacts;
  if (f?.outcome) return outcome[f.outcome] ?? "已结束";
  if (needsInput(s)) {
    const kind =
      f?.requests?.find((r) => r.kind === "permission")?.kind ??
      f?.requests?.[0]?.kind;
    return kind ? request[kind] : "等待处理";
  }
  if (s.state !== "running")
    return s.state === "unverified" ? "状态未知" : "空闲";
  const current = f?.activity;
  if (current?.retrying) return "重试中";
  if (current?.compactingSince) return "压缩上下文";
  if (current?.delegating) return "协作中";
  if (current?.openCall?.work) return work[current.openCall.work];
  if (current?.awaitsModel) return "等待模型";
  return current?.work ? work[current.work] : "执行中";
}

export function contextPercent(s: Session) {
  const p = s.contextFill == null ? s.contextPercent : s.contextFill * 100;
  return typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= 100
    ? Math.round(p)
    : null;
}

export function tokenLabel(n: number) {
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 1000) return String(n);
  const m = n >= 1e6;
  return +(n / (m ? 1e6 : 1e3)).toFixed(1) + (m ? "M" : "K");
}

export const folder = (s: Session) =>
  summary(s.cwd || s.project || "") || unknown;
export const basename = (dir: string) =>
  dir.split(/[\\/]/).filter(Boolean).at(-1) || dir;
export function folderKey(s: Session) {
  const d = folder(s);
  return /^[a-z]:[\\/]/i.test(d)
    ? d.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
    : d;
}

export function deskRows(s: Snapshot | null, client: string) {
  const result: Session[] = [];
  for (const { id } of monitoredAgents(s)) {
    if (client !== "all" && client !== id) continue;
    const rows = turns(s, id);
    const seen = new Set(rows.filter(isLive).map((r) => r.id));
    for (const row of rows) {
      if (!isLive(row)) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
      }
      result.push(row);
    }
  }
  return result.sort(
    (a, b) =>
      weight[laneOf(a)] - weight[laneOf(b)] ||
      (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
  );
}

export function matchRows(rows: Session[], project: string, query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((s) => {
    if (project && folderKey(s) !== project) return false;
    if (!words.length) return true;
    const text = [
      sessionTitle(s.title),
      folder(s),
      agentName(s.source),
      s.model,
      s.modelName,
      activity(s),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function partition(rows: Session[], lane: Lane, limit: number) {
  const counts = { all: rows.length, attention: 0, running: 0, recent: 0 };
  const visible: Session[] = [];
  for (const row of rows) {
    const key = laneOf(row);
    counts[key]++;
    if (
      (lane === "all" || lane === key) &&
      (key !== "recent" || counts.recent <= limit)
    )
      visible.push(row);
  }
  return { counts, visible, more: counts[lane] - visible.length };
}
