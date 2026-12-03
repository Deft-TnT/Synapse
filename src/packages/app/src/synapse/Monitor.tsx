import { useEffect, useState } from "react";
import { ArrowUpRight, Clock3, Folder, Radio, RefreshCw } from "lucide-react";
import type { Session, Snapshot } from "@agent-hud/protocol";
import antigravity from "@agent-hud/hud/assets/antigravity.png";
import chatgpt from "@agent-hud/hud/assets/chatgpt.png";
import deepseek from "@agent-hud/hud/assets/deepseek.png";
import claude from "@agent-hud/hud/assets/claude.png";
import {
  agents,
  duration,
  project,
  readings,
  monitoredAgents,
  resetText,
  stamp,
  status,
  taskKey,
  tasks,
  unknown,
} from "./state";

const images: Record<string, string> = {
  antigravity,
  chatgpt,
  deepseek,
  claude,
};
export const Icon = ({ id }: { id: string }) => (
  <img
    className="agent-icon"
    draggable={false}
    alt=""
    src={images[agents.find((a) => a.id === id)?.icon ?? ""]}
  />
);
export type Open = (id: string, session?: Session | string) => void;

export function quotaLabel(q: Snapshot["quotas"][number]) {
  if (q.windowDurationSeconds === 18_000 || /^(5h|5\s*小时)/i.test(q.name))
    return "5 小时额度";
  if (
    q.windowDurationSeconds === 604_800 ||
    /week|周/.test(q.name.toLowerCase())
  )
    return "每周额度";
  return q.name;
}

export function Quotas({
  s,
  id,
  active = true,
}: {
  s: Snapshot | null;
  id: string;
  active?: boolean;
}) {
  const { quotas, balances, accounts } = readings(s, id);
  const [now, setNow] = useState(Date.now);
  const ticking = quotas.some((q) => !!q.resetAt);
  useEffect(() => {
    if (!ticking || !active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, active]);
  const label = accounts[0]?.label?.trim();
  return (
    <div className="quotas">
      {label && <strong className="account-label">{label}</strong>}
      {!quotas.length && !balances.length && (
        <div className="reading">
          <span>账户额度 / 余额</span>
          <small>
            {id === "antigravity"
              ? accounts.length
                ? "已收到 agy CLI 回调，尚无可显示的周期额度"
                : "桌面版未提供额度。请在设置中连接 agy CLI 状态行，并使用 CLI 后查看。"
              : unknown}
          </small>
        </div>
      )}
      {quotas.map((q) => (
        <div className="quota" key={q.id}>
          <div className="reading">
            <span>{quotaLabel(q)}</span>
            <strong>
              {q.usedPercent == null
                ? unknown
                : (100 - q.usedPercent).toLocaleString("zh-CN", {
                    maximumFractionDigits: 1,
                  }) + "% 剩余"}
            </strong>
          </div>
          {q.usedPercent != null && (
            <progress
              max={100}
              value={Math.max(0, 100 - q.usedPercent)}
              aria-label={quotaLabel(q) + "剩余量"}
            />
          )}
          <small>
            {q.status === "stale"
              ? "读数已过期 · 最后更新 " + stamp(q.observedAt) + " · "
              : ""}
            刷新 {stamp(q.resetAt)} · 倒计时 {resetText(q, now)}
          </small>
        </div>
      ))}
      {quotas.length > 0 &&
        accounts
          .filter((a) => a.stale)
          .map((a) => (
            <small key={a.id}>
              账户读数已过期 · 最后更新 {stamp(a.checkedAt)}
            </small>
          ))}
      {balances.map((b) => (
        <div className="quota" key={b.id}>
          <div className="reading">
            <span>{b.label || "账户余额"}</span>
            <strong>
              {b.currency} {b.amount?.toLocaleString("zh-CN") ?? unknown}
            </strong>
          </div>
          {accounts
            .filter((a) => a.id === b.accountId && a.stale)
            .map((a) => (
              <small key={a.id}>
                读数已过期 · 最后更新 {stamp(a.checkedAt)}
              </small>
            ))}
        </div>
      ))}
    </div>
  );
}
export function TaskRows({
  s,
  id,
  open,
}: {
  s: Snapshot | null;
  id: string;
  open: Open;
}) {
  const rows = tasks(s, id),
    reliable = s?.providers.find((a) => a.id === id);
  const known =
    !!s &&
    !!reliable?.enabled &&
    (rows.length > 0 ||
      (!!reliable.detected &&
        !!s.sessions.some((r) => r.source === id && r.state !== "unverified")));
  return (
    <section className="task-list">
      <div className="list-label">
        活动任务 <b>{known ? rows.length : "—"}</b>
      </div>
      {rows.map((r) => (
        <div className="task" key={taskKey(r)}>
          <details>
            <summary>{r.title || unknown}</summary>
            <p>{r.title || unknown}</p>
          </details>
          <button
            className="icon-button jump"
            title="打开会话"
            aria-label={"打开会话 " + r.title}
            onClick={() => open(id, r)}
          >
            <ArrowUpRight size={15} />
          </button>
          <div className="task-meta">
            <span className={r.state === "running" ? "running" : "waiting"}>
              {r.state === "running" ? "执行中" : "等待处理"}
            </span>
            <span className="mono" title={project(r)}>
              <Folder size={11} /> {project(r)}
            </span>
          </div>
          <small>
            {r.modelName || r.model || unknown} ·{" "}
            {duration(r.liveFacts?.turnStartedAt, s?.generatedAt)}
          </small>
        </div>
      ))}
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
}: {
  s: Snapshot | null;
  id: string;
  open: Open;
  active: boolean;
}) {
  const [tone, label] = status(s, id),
    agent = agents.find((a) => a.id === id)!;
  return (
    <article className="agent-card">
      <header>
        <div className="icon-tile">
          <Icon id={id} />
        </div>
        <div>
          <h2>{agent.name}</h2>
          <span className={"status " + tone}>{label}</span>
        </div>
        <button
          onClick={() => open(id)}
          className="icon-button jump"
          title={"打开 " + agent.name}
          aria-label={"打开 " + agent.name}
        >
          <ArrowUpRight size={17} />
        </button>
      </header>
      <div className="connection">
        <span>
          {s?.providers.find((p) => p.id === id)?.detected
            ? "已发现本地客户端"
            : s
              ? "未检测到客户端"
              : "连接状态暂不可用"}
        </span>
        <span>
          额度读取{" "}
          {stamp(
            s?.providers.find((p) => p.id === id)?.accountStatus?.checkedAt,
          )}
        </span>
      </div>
      <Quotas s={s} id={id} active={active} />
      <TaskRows s={s} id={id} open={open} />
    </article>
  );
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
  const visible = monitoredAgents(s);
  const activeFilter = visible.some((a) => a.id === filter) ? filter : "all";
  const running = visible
    .flatMap((a) => tasks(s, a.id))
    .filter((t) => t.state === "running").length;
  return (
    <>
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
            <span className="divider">/</span> 已观察到的执行任务{" "}
            {s ? running : "—"}
          </p>
        </div>
        <button onClick={refresh} disabled={busy}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      <div className="section-head">
        <h3>
          <Radio size={16} /> 客户端
        </h3>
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
      </div>
      <div
        className="agent-grid"
        data-card-count={activeFilter === "all" ? visible.length : 1}
      >
        {s && !visible.length && (
          <p className="empty-line">
            后台监控已全部关闭。请前往「设置 → 客户端」开启需要监控的客户端。
          </p>
        )}
        {visible
          .filter((a) => activeFilter === "all" || a.id === activeFilter)
          .map((a) => (
            <AgentCard key={a.id} id={a.id} s={s} open={open} active={active} />
          ))}
      </div>
      <footer>
        <Clock3 size={13} /> 快照时间 {stamp(s?.generatedAt)}
        <span>任务覆盖范围取决于客户端提供的本机日志与事件。</span>
      </footer>
    </>
  );
}
