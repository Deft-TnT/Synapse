import { useEffect, useState } from "react";
import { GitPullRequest, ArrowRight, RefreshCw } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Snapshot } from "@agent-hud/protocol";
import { agents, project, unknown } from "./state";
import type { Open } from "./Monitor";

type Party = { client: string; sessionId: string; title?: string };
type Receipt = {
  id: string;
  chain: string;
  from: Party;
  to: Party;
  state: string;
  at: number;
  pass: number;
  reason?: string;
  project?: string;
  task?: {
    model_status: string;
    model_request: unknown;
    evidence?: { model?: string; effort?: string; source?: string };
    report?: unknown;
    audit?: unknown;
    scoped_diff?: { files: unknown[]; patch?: string };
  };
};
type Task = NonNullable<Receipt["task"]> & {
  task_id: string;
  parent_task_id?: string;
  origin: Party;
  executor: Party;
  updated_at: number;
  round: number;
  state: string;
  project: string;
  title: string;
  error?: string;
};
export function Collaboration({ s, open }: { s: Snapshot | null; open: Open }) {
  const [rows, setRows] = useState<Receipt[]>([]),
    [error, setError] = useState(""),
    [revision, refresh] = useState(0);
  const [agent, filterAgent] = useState(""),
    [stage, filterStage] = useState(""),
    [path, filterPath] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const data = isTauri()
          ? await Promise.all([
              invoke<Receipt[]>("collaboration_receipts"),
              invoke<Task[]>("collaboration_tasks"),
            ]).then(([old, tasks]) => [
              ...tasks.map((t) => ({
                id: t.task_id,
                chain: t.parent_task_id || t.task_id,
                from: t.origin,
                to: { ...t.executor, title: t.title },
                at: t.updated_at,
                pass: t.round + 1,
                state: t.state,
                project: t.project,
                reason: t.error,
                task: t,
              })),
              ...old,
            ])
          : [];
        if (live) {
          setRows(data);
          setError(isTauri() ? "" : "本机协作记录暂不可用");
        }
      } catch (e) {
        if (live) setError(String(e));
      }
    };
    void load();
    const timer = setInterval(load, 1200);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [revision]);
  const session = (who: Party) =>
    s?.sessions.find(
      (r) =>
        (r.source === who.client || r.clientId === who.client) &&
        (r.id === who.sessionId ||
          r.id === who.client + ":" + who.sessionId ||
          r.id === who.client + ":" + who.sessionId + ":main"),
    );
  const repo = (r: Receipt) =>
    r.project || project(session(r.to) ?? session(r.from));
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const filtered = rows.filter(
    (r) =>
      (!agent ||
        [r.from.client, r.to.client].some(
          (id) => id === agent || id.startsWith(agent + "-"),
        )) &&
      (!stage || r.state === stage) &&
      (!path || repo(r) === path),
  );
  const groups = new Map<string, Receipt[]>();
  for (const row of filtered) {
    const id = row.chain || row.id;
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>协作任务</h1>
          <p>本机交接记录与执行回执</p>
        </div>
        <button onClick={() => refresh((n) => n + 1)}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      <div className="filters">
        <select
          aria-label="Agent 筛选"
          value={agent}
          onChange={(e) => filterAgent(e.target.value)}
        >
          <option value="">所有 Agent</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          aria-label="状态筛选"
          value={stage}
          onChange={(e) => filterStage(e.target.value)}
        >
          <option value="">所有状态</option>
          {[...new Set(rows.map((r) => r.state))].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="项目筛选"
          value={path}
          onChange={(e) => filterPath(e.target.value)}
        >
          <option value="">所有项目</option>
          {[...new Set(rows.map(repo))].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      {error && <p role="status">{error}</p>}
      {!groups.size ? (
        <div className="empty-panel">
          <GitPullRequest size={27} />
          <h2>{rows.length ? "没有符合筛选的任务" : "暂无协作记录"}</h2>
          <p>已记录的跨端交接将在这里按任务显示。</p>
        </div>
      ) : (
        [...groups].map(([id, items]) => (
          <article className="receipt" key={id}>
            <details>
              <summary>
                <strong>{items[0].to.title || name(items[0].to.client)}</strong>{" "}
                <span>{items[0].state}</span>
              </summary>
              <p className="mono">
                {id} · {repo(items[0])}
              </p>
              {items
                .slice()
                .sort((a, b) => a.at - b.at)
                .map((r) => (
                  <div className="receipt-line" key={r.id}>
                    <small>
                      {new Date(r.at).toLocaleString("zh-CN")} · 第 {r.pass}{" "}
                      次交接 · {r.state}
                    </small>
                    <div>
                      <button
                        disabled={!r.from.sessionId}
                        onClick={() => open(r.from.client, r.from.sessionId)}
                      >
                        {name(r.from.client)}
                      </button>
                      <ArrowRight size={14} />
                      <button
                        disabled={!r.to.sessionId}
                        onClick={() => open(r.to.client, r.to.sessionId)}
                      >
                        {name(r.to.client)}
                      </button>
                    </div>
                    {r.reason && <p>{r.reason}</p>}
                    {r.task && (
                      <details>
                        <summary>模型验证与审计记录</summary>
                        <p>
                          {r.task.model_status} ·{" "}
                          {JSON.stringify(r.task.model_request)} ·{" "}
                          {JSON.stringify(r.task.evidence ?? unknown)}
                        </p>
                        <pre>
                          {JSON.stringify(r.task.report ?? unknown, null, 2)}
                        </pre>
                        <pre>
                          {JSON.stringify(r.task.audit ?? unknown, null, 2)}
                        </pre>
                        <pre>
                          {r.task.scoped_diff?.patch ??
                            JSON.stringify(
                              r.task.scoped_diff?.files ?? unknown,
                              null,
                              2,
                            )}
                        </pre>
                      </details>
                    )}
                  </div>
                ))}
              <p>
                执行模型{" "}
                {items[0].task
                  ? (items[0].task.evidence?.model ?? unknown)
                  : session(items[0].to)?.modelName ||
                    session(items[0].to)?.model ||
                    unknown}{" "}
                {!items[0].task && (
                  <> · 审计报告 / 变更摘要 / 定向取消 {unknown}</>
                )}
              </p>
            </details>
          </article>
        ))
      )}
    </>
  );
}
