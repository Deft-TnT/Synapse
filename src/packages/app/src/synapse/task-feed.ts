import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { chains } from "./relay";
import type { TaskData } from "./task-details";

type Feed = { revision: number; counts: Record<string, number> | null };
const help: Record<string, string> = {
  AWAITING_RECEIVER:
    "请将领取指令发到目标客户端的同目录对话。领取前不会发送任务正文。",
  WAITING_APPROVAL:
    "打开执行会话，核对工具和授权范围。若本轮已经结束，请先确认原任务状态，避免重复派发。",
  DELIVERY_UNCERTAIN:
    "客户端还没有确认收件。先核对执行会话和任务 ID，避免重复执行。",
  PAUSED: "检查原执行会话是否已结束。如有结果，使用原任务 ID 补交报告。",
  REVISION_REQUIRED: "请查看审计意见，在原发起会话决定是否修订。",
  CLIENT_OFFLINE: "启动目标客户端并检查 Synapse MCP 连接，再核实任务状态。",
  QUOTA_EXHAUSTED: "检查目标端的额度重置时间，恢复后再继续。",
};
export const nextStep = (code: string) => help[code];
export function attentionCount(feed: Feed) {
  return Object.keys(help).reduce((n, k) => n + (feed.counts?.[k] ?? 0), 0);
}

// The Rust notice observer owns the event cursor. Reopening a hidden window
// reads only its cached counts. Diff bodies stay on the collaboration page.
export function useTaskFeed(active: boolean) {
  const [feed, set] = useState<Feed>({ revision: 0, counts: null });
  useEffect(() => {
    if (!active || !isTauri()) return;
    let live = true;
    const update = (next: Feed | null) => {
      if (live && next)
        set((old) => (next.revision > old.revision ? next : old));
    };
    const stop = listen<Feed>("synapse:task-feed", (e) => update(e.payload));
    void stop
      .then(() => invoke<Feed>("synapse_task_feed"))
      .then(update)
      .catch(() => {});
    return () => {
      live = false;
      void stop.then((un) => un()).catch(() => {});
    };
  }, [active]);
  return { pending: attentionCount(feed), revision: feed.revision };
}

export type Party = { client: string; sessionId: string; title?: string };
export type Receipt = {
  id: string;
  chain: string;
  from: Party;
  to: Party;
  state: string;
  at: number;
  pass: number;
  reason?: string;
  project?: string;
  task?: TaskData & { continued_from_task_id?: string };
};
type Task = NonNullable<Receipt["task"]> & {
  task_id: string;
  parent_task_id?: string;
  continued_from_task_id?: string;
  origin: Party;
  executor: Party;
  updated_at: number;
  round: number;
  state: string;
  project: string;
  title: string;
  error?: string;
};
export async function loadReceipts() {
  return isTauri()
    ? await Promise.all([
        invoke<Receipt[]>("collaboration_receipts"),
        invoke<Task[]>("collaboration_tasks"),
      ]).then(([old, tasks]) => {
        const roots = chains(tasks);
        return [
          ...tasks.map((t) => ({
            id: t.task_id,
            chain: roots.get(t.task_id) || t.task_id,
            from: t.origin,
            to: { ...t.executor, title: t.title },
            at: t.updated_at,
            pass: t.round + 1,
            state:
              t.state === "DISPATCHED" &&
              ["antigravity", "codex"].includes(t.executor.client)
                ? "PREPARING_PROJECT"
                : t.state,
            project: t.project,
            reason: t.error,
            task: t,
          })),
          ...old,
        ].sort((a, b) => b.at - a.at);
      })
    : [];
}
