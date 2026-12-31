import { useEffect, useState } from "react";
import { ReceiptGroup } from "./ReceiptGroup";
import { Workbench } from "./Workbench";
import { GitPullRequest, ArrowRight, RefreshCw } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Snapshot } from "@agent-hud/protocol";
import { agents, project, unknown } from "./state";
import type { Open } from "./Monitor";
import { isPair, localFolder, pair, type Relay } from "./relay";
import { RelaySheet } from "./RelaySheet";
import { summary } from "./privacy";
import { loadReceipts, nextStep, type Receipt, type Party } from "./task-feed";
import {
  ProjectLabel,
  ProjectConversation,
  OpenExecutor,
} from "./ProjectConversation";
import { TaskDetails, TaskStatus, taskLabel } from "./task-details";

export function Collaboration({
  s,
  open,
  active = true,
  sequence = 0,
}: {
  s: Snapshot | null;
  open: Open;
  active?: boolean;
  sequence?: number;
}) {
  const [relay, send] = useState<Relay>();
  const [rows, setRows] = useState<Receipt[]>([]),
    [error, setError] = useState(""),
    [revision, refresh] = useState(0),
    [clearing, setClearing] = useState(false),
    [feedback, setFeedback] = useState("");
  const [agent, filterAgent] = useState(""),
    [stage, filterStage] = useState(""),
    [path, filterPath] = useState("");
  useEffect(() => {
    if (!active) return;
    let live = true;
    const load = async () => {
      try {
        const data = await loadReceipts();
        if (live) {
          setRows(data);
          setError(isTauri() ? "" : "本机协作记录暂不可用");
        }
      } catch (e) {
        if (live) setError(String(e));
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [revision, active, sequence]);
  useEffect(() => {
    if (!active) return;
    const until = Math.min(
      ...rows
        .filter((r) => r.state === "AWAITING_RECEIVER")
        .map((r) => r.task?.receiver_until ?? Infinity),
    );
    if (!Number.isFinite(until)) return;
    const timer = window.setTimeout(
      () => refresh((n) => n + 1),
      Math.max(1000, until - Date.now() + 100),
    );
    return () => clearTimeout(timer);
  }, [active, rows]);
  const archive = async () => {
    setClearing(true);
    try {
      const count = await invoke<number>("collaboration_archive_completed");
      setFeedback(`已清理 ${count} 条已完成记录，可继续引用其任务 ID`);
      refresh((n) => n + 1);
    } catch (e) {
      setFeedback("清理失败 · " + String(e));
    } finally {
      setClearing(false);
    }
  };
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
  const name = (id: string) =>
    id === "synapse"
      ? "本机工作台"
      : (agents.find((a) => a.id === id)?.name ?? id);
  const filtered = rows.filter(
    (r) =>
      (!agent ||
        [r.from.client, r.to.client].some(
          (id) => id === agent || id.startsWith(agent + "-"),
        )) &&
      (!stage ||
        r.state === stage ||
        (stage === "attention" && !!nextStep(r.state))) &&
      (!path || repo(r) === path),
  );
  const groups = new Map<string, Receipt[]>();
  const pending = rows.filter((r) => nextStep(r.state)).length;
  // A native session cannot jump back in time. Keep the continuation
  // action on the latest known link, even when a filter hides that link.
  const continued = new Set(
    rows.flatMap((r) =>
      r.task?.continued_from_task_id &&
      !(r.state === "FAILED" && !r.to.sessionId)
        ? [r.task.continued_from_task_id]
        : [],
    ),
  );
  for (const row of filtered) {
    const id = row.chain || row.id;
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  return (
    <>
      <Workbench
        rows={rows}
        s={s}
        open={open}
        send={send}
        error={error}
        refresh={() => refresh((n) => n + 1)}
      >
        <div className="page-head">
          <div>
            <h1>协作任务</h1>
            <p>本机交接记录与执行回执</p>
          </div>
          <div className="task-actions">
            <button
              disabled={
                clearing ||
                !rows.some((row) => row.task && row.state === "COMPLETED")
              }
              onClick={() => void archive()}
            >
              清理已完成记录
            </button>
            <button onClick={() => refresh((n) => n + 1)}>
              <RefreshCw size={14} /> 刷新
            </button>
          </div>
        </div>
        <div className="filters">
          <select
            aria-label="客户端筛选"
            value={agent}
            onChange={(e) => filterAgent(e.target.value)}
          >
            <option value="">所有客户端</option>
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
            <option value="attention">需要处理 · {pending}</option>
            {[...new Set(rows.map((r) => r.state))].map((v) => (
              <option key={v} value={v}>
                {taskLabel(v)}
              </option>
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
          {(pending > 0 || stage === "attention") && (
            <button
              className="pending-tasks"
              aria-pressed={stage === "attention"}
              onClick={() =>
                filterStage(stage === "attention" ? "" : "attention")
              }
            >
              {stage === "attention" ? "显示所有状态" : "待处理 " + pending}
            </button>
          )}
        </div>
        {(error || feedback) && <p role="status">{error || feedback}</p>}
        {!groups.size ? (
          <div className="empty-panel">
            <GitPullRequest size={27} />
            <h2>{rows.length ? "没有符合筛选的任务" : "暂无协作记录"}</h2>
            <p>已记录的跨端交接将在这里按任务显示。</p>
          </div>
        ) : (
          [...groups].map(([id, items]) => (
            <ReceiptGroup
              key={id}
              heading={
                <>
                  <ProjectLabel path={items[0].project} />
                  <strong>
                    {summary(items[0].to.title) || name(items[0].to.client)}
                  </strong>{" "}
                  {items.length > 1 && <small> · {items.length} 次交接</small>}
                  <TaskStatus state={items[0].state} />
                </>
              }
            >
              {() => (
                <>
                  <p className="mono">
                    {id} · {summary(repo(items[0]))}
                  </p>
                  {items
                    .slice()
                    .sort((a, b) => a.at - b.at)
                    .map((r, index) => (
                      <div className="receipt-line" key={r.id}>
                        <small>
                          {new Date(r.at).toLocaleString("zh-CN")} ·{" "}
                          {items.length > 1
                            ? "交接 " + (index + 1) + " · "
                            : ""}
                          {r.pass > 1 ? "修订 " + (r.pass - 1) + " 轮 · " : ""}
                          {taskLabel(r.state)}
                        </small>
                        <div>
                          <button
                            disabled={
                              r.from.client === "synapse" || !r.from.sessionId
                            }
                            onClick={() =>
                              open(r.from.client, r.from.sessionId)
                            }
                          >
                            {name(r.from.client)}
                          </button>
                          <ArrowRight size={14} />
                          <OpenExecutor
                            r={r}
                            label={name(r.to.client)}
                            open={open}
                          />
                          {r.task &&
                            !continued.has(r.id) &&
                            r.state === "COMPLETED" &&
                            r.to.sessionId &&
                            isPair(r.from.client) &&
                            pair(r.from.client) === r.to.client &&
                            localFolder(r.project) && (
                              <button
                                onClick={() => {
                                  if (isPair(r.from.client) && r.project)
                                    send({
                                      source: r.from.client,
                                      session: r.from.sessionId,
                                      path: r.project,
                                      previous: r.id,
                                      visible: r.task?.route === "visible",
                                    });
                                }}
                              >
                                接着上轮
                              </button>
                            )}
                        </div>
                        {items.length > 1 && <p>{summary(r.to.title)}</p>}
                        <ProjectConversation r={r} />
                        {r.reason && <p>{summary(r.reason)}</p>}
                        {nextStep(r.state) && (
                          <p className="next-step">{nextStep(r.state)}</p>
                        )}
                        {r.task && (
                          <TaskDetails
                            task={r.task}
                            id={r.id}
                            state={r.state}
                          />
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
                </>
              )}
            </ReceiptGroup>
          ))
        )}
      </Workbench>
      {relay && (
        <RelaySheet
          target={relay}
          s={s}
          open={open}
          close={() => send(undefined)}
        />
      )}
    </>
  );
}
