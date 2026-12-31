import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Clock3,
  Folder,
  RefreshCw,
  ChevronsDownUp,
  ChevronsUpDown,
} from "lucide-react";
import type { Snapshot } from "@agent-hud/protocol";
import {
  duration,
  monitoredAgents,
  needsInput,
  stamp,
  status,
  taskKey,
  tasks,
  unknown,
} from "./state";
import {
  activity,
  agentName,
  contextPercent,
  deskRows,
  folder,
  laneOf,
} from "./session-desk";
import { summary, sessionTitle } from "./privacy";
import { Icon, type Open } from "./agent-icon";
import { SessionDesk } from "./SessionDesk";
import { Quotas } from "./QuotaCard";
export { Icon, type Open } from "./agent-icon";
export { Quotas, quotaLabel } from "./QuotaCard";

export function TaskRows({
  s,
  id,
  open,
}: {
  s: Snapshot | null;
  id: string;
  open: Open;
}) {
  const reliable = s?.providers.find((a) => a.id === id);
  if (!reliable?.enabled) return null;
  const rows = tasks(s, id);
  const known =
    rows.length > 0 ||
    (!!reliable.detected &&
      s?.sessions.some((r) => r.source === id && r.state !== "unverified"));
  return (
    <section className="task-list">
      <div className="list-label">
        活动任务 <b>{known ? rows.length : "—"}</b>
      </div>
      {rows.map((r) => {
        const label = sessionTitle(r.title) || unknown;
        const ctx = contextPercent(r);
        return (
          <div className="task" key={taskKey(r)}>
            <details>
              <summary>{label}</summary>
              <p>{label}</p>
            </details>
            <button
              className="icon-button jump"
              title="打开会话"
              aria-label={"打开会话 " + label}
              onClick={() => open(id, r)}
            >
              <ArrowUpRight size={15} />
            </button>
            <div className="task-meta">
              <span className={needsInput(r) ? "waiting" : "running"}>
                {activity(r)}
              </span>
              <span className="mono" title={folder(r)}>
                <Folder size={11} /> {folder(r)}
              </span>
            </div>
            <small>
              {summary(r.modelName || r.model) || unknown} ·{" "}
              {duration(r.liveFacts?.turnStartedAt, s?.generatedAt)}
              {ctx != null ? " · 上下文 " + ctx + "%" : ""}
            </small>
          </div>
        );
      })}
      {!rows.length && (
        <div className="empty-line">
          {known ? "当前未观察到活动任务" : unknown}
        </div>
      )}
    </section>
  );
}

export function AgentCard({
  s,
  id,
  open,
  active,
  compact,
}: {
  s: Snapshot | null;
  id: string;
  open: Open;
  active: boolean;
  compact: boolean;
}) {
  const [tone, label] = status(s, id);
  const count = tasks(s, id).length;
  const name = agentName(id);
  return (
    <article className="agent-card" data-tone={tone}>
      <header>
        <div className="icon-tile">
          <Icon id={id} />
        </div>
        <div>
          <h2>{name}</h2>
          <span className={"status " + tone}>
            {label}
            {count > 1 ? " · " + count + " 项活动" : ""}
          </span>
        </div>
        <button
          onClick={() => open(id)}
          className="icon-button jump"
          title={"打开 " + name}
          aria-label={"打开 " + name}
        >
          <ArrowUpRight size={16} />
        </button>
      </header>
      {!compact && <Quotas s={s} id={id} active={active} main />}
    </article>
  );
}

const compactKey = "synapse.monitor.compact";
const small = "(max-height: 640px), (max-width: 930px)";
function useDensity() {
  const [compact, set] = useState(
    () =>
      (localStorage.getItem(compactKey) ??
        String(matchMedia(small).matches)) === "true",
  );
  useEffect(() => {
    const mq = matchMedia(small);
    const resize = () => {
      if (localStorage.getItem(compactKey) == null) set(mq.matches);
    };
    mq.addEventListener("change", resize);
    return () => mq.removeEventListener("change", resize);
  }, []);
  return {
    compact,
    toggle: () => {
      localStorage.setItem(compactKey, String(!compact));
      set(!compact);
    },
  };
}
export function Monitor({
  s,
  open,
  refresh,
  busy,
  active = true,
}: {
  s: Snapshot | null;
  open: Open;
  refresh: () => void;
  busy: boolean;
  active?: boolean;
}) {
  const [filter, setFilter] = useState("all");
  const { compact, toggle } = useDensity();
  const visible = monitoredAgents(s);
  const activeFilter = visible.some((a) => a.id === filter) ? filter : "all";
  const rows = deskRows(s, activeFilter);
  const running = rows.filter((r) => laneOf(r) === "running").length;
  const pending = rows.filter(needsInput).length;
  const cards = visible.filter(
    (a) => activeFilter === "all" || a.id === activeFilter,
  );
  return (
    <div className="monitor">
      <div className="page-head">
        <div>
          <h1>监控面板</h1>
          <p>
            <span className="signal" />{" "}
            {s
              ? s.mode === "demo"
                ? "演示数据"
                : "本机采集"
              : "连接采集服务中"}{" "}
            <span className="divider">/</span>
            {s ? running : "—"} 项执行中
            {pending > 0 && (
              <span className="attention-count"> · {pending} 项待处理</span>
            )}
          </p>
        </div>
        <div className="monitor-tools">
          {visible.length > 0 && (
            <button
              onClick={toggle}
              aria-expanded={!compact}
              aria-controls="agent-cards"
            >
              {compact ? (
                <ChevronsUpDown size={14} />
              ) : (
                <ChevronsDownUp size={14} />
              )}
              {compact ? "展开额度" : "收起额度"}
            </button>
          )}
          <select
            aria-label="筛选客户端"
            value={activeFilter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">全部客户端</option>
            {visible.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button
            onClick={refresh}
            disabled={busy}
            title="刷新本机快照 · Ctrl+R"
          >
            <RefreshCw size={14} />
            刷新
          </button>
        </div>
      </div>
      <div
        className="agent-grid"
        id="agent-cards"
        data-compact={compact}
        data-card-count={cards.length}
      >
        {s && !visible.length && (
          <p className="empty-line">
            后台监控已全部关闭。请前往「设置 → 客户端」开启需要监控的客户端。
          </p>
        )}
        {cards.map((a) => (
          <AgentCard
            key={a.id}
            id={a.id}
            s={s}
            open={open}
            active={active}
            compact={compact}
          />
        ))}
      </div>
      {visible.length > 0 && <SessionDesk rows={rows} s={s} open={open} />}
      <footer>
        <Clock3 size={13} /> 快照时间 {stamp(s?.generatedAt)}
        <span>仅显示客户端提供的本机会话与事件</span>
      </footer>
    </div>
  );
}
