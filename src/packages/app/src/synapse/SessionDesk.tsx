import { useEffect, useRef, useState } from "react";
import type { Session, Snapshot } from "@agent-hud/protocol";
import {
  ArrowRightLeft,
  ArrowUpRight,
  Folder,
  Inbox,
  Search,
  X,
} from "lucide-react";
import { Icon, type Open } from "./agent-icon";
import { summary, sessionTitle } from "./privacy";
import { duration, stamp, taskKey, unknown } from "./state";
import {
  activity,
  agentName,
  basename,
  contextPercent,
  folder,
  folderKey,
  laneOf,
  lanes,
  matchRows,
  partition,
  tokenLabel,
  type Lane,
} from "./session-desk";
import { isPair, localFolder, type Relay } from "./relay";
import { RelaySheet } from "./RelaySheet";
import { UsageSheet } from "./UsageSheet";

function SessionRow({
  r,
  at,
  open,
  send,
  inspect,
  focus,
}: {
  r: Session;
  at?: string;
  open: Open;
  send: (t: Relay) => void;
  inspect: (s: Session) => void;
  focus: () => void;
}) {
  const label = sessionTitle(r.title) || "未命名会话";
  const path = folder(r);
  const lane = laneOf(r);
  const time =
    lane === "recent"
      ? stamp(r.updatedAt)
      : duration(r.liveFacts?.turnStartedAt, at);
  const ctx = contextPercent(r);
  const tokens = tokenLabel(r.tokens);
  const model = summary(r.modelName || r.model);
  const source = r.source;
  const from = r.cwd || r.project;
  const outcome = r.liveFacts?.outcome;
  const tone =
    outcome === "failed" || outcome === "limited"
      ? "failed"
      : outcome === "completed"
        ? "idle"
        : lane === "attention"
          ? "waiting"
          : lane;
  return (
    <div className={"desk-row" + (lane === "recent" ? "" : " task")}>
      <div className="desk-identity">
        <div className="desk-avatar" title={agentName(source)}>
          <Icon id={source} />
        </div>
        <div>
          <button
            title={label}
            className="desk-title"
            onClick={() => open(source, r)}
          >
            {label}
          </button>
          <div className="desk-meta">
            <button
              disabled={path === unknown}
              className="desk-folder"
              title={path}
              onClick={focus}
            >
              <Folder size={12} />
              <span>{basename(path)}</span>
            </button>
            <span title={model || agentName(source)}>
              {model || agentName(source)}
            </span>
          </div>
        </div>
      </div>
      <span className={"desk-status status " + tone}>{activity(r)}</span>
      <button
        className="context"
        title="查看会话用量"
        aria-haspopup="dialog"
        aria-label={"会话用量 " + label}
        onClick={() => inspect(r)}
      >
        {ctx != null && (
          <span
            className={ctx >= 80 ? "pressure" : ""}
            title={"上下文占用 " + ctx + "%"}
          >
            <i
              style={{
                background:
                  "conic-gradient(currentColor " + ctx + "%, var(--line) 0)",
              }}
            />
            上下文 {ctx}%
          </span>
        )}
        {tokens && (
          <span
            title={r.tokens.toLocaleString("zh-CN") + " 个词元（含子任务）"}
          >
            {tokens} 词元
          </span>
        )}
        {!tokens && ctx == null && <span>查看用量</span>}
      </button>
      <time title={lane === "recent" ? "最后活动" : "本轮耗时"}>
        {time === unknown ? "—" : time}
      </time>
      <div className="desk-actions">
        {isPair(source) && localFolder(from) && (
          <button
            className="icon-button"
            aria-label={"双端接力 " + label}
            title="准备只读交接单"
            onClick={() => send({ source, path: from, session: r.id })}
          >
            <ArrowRightLeft size={15} />
          </button>
        )}
        <button
          className="icon-button"
          aria-label={"打开会话 " + label}
          title="打开会话"
          onClick={() => open(source, r)}
        >
          <ArrowUpRight size={17} />
        </button>
      </div>
    </div>
  );
}
export function SessionDesk({
  rows,
  s,
  open,
}: {
  rows: Session[];
  s: Snapshot | null;
  open: Open;
}) {
  const [query, search] = useState(""),
    [folderId, focus] = useState(""),
    [view, switchTo] = useState<Lane>("all"),
    [limit, extend] = useState(10);
  const [relay, send] = useState<Relay>();
  const [inspected, inspect] = useState<Session>();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== "k" ||
        document.querySelector("dialog[open],.launch-intro")
      )
        return;
      e.preventDefault();
      box.current?.focus();
      box.current?.select();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const dirs = new Map<string, string>();
  for (const r of rows)
    if (folder(r) !== unknown) dirs.set(folderKey(r), folder(r));
  const active = dirs.has(folderId) ? folderId : "";
  const { counts, visible, more } = partition(
    matchRows(rows, active, query),
    view,
    limit,
  );
  const choose = (v: Lane) => {
    switchTo(v);
    extend(10);
  };
  const selectFolder = (v: string) => {
    focus(v);
    extend(10);
  };
  const type = (v: string) => {
    search(v);
    extend(10);
  };
  return (
    <section className="desk" aria-label="会话收件箱">
      <div className="desk-head">
        <h2>
          <Inbox size={17} />
          会话收件箱
        </h2>
        <div className="desk-filter">
          <select
            aria-label="筛选项目"
            title={dirs.get(active) || "全部项目"}
            value={active}
            onChange={(e) => selectFolder(e.target.value)}
          >
            <option value="">全部项目</option>
            {Array.from(dirs, ([id, path]) => (
              <option key={id} value={id}>
                {path}
              </option>
            ))}
          </select>
          <div className="desk-search">
            <Search size={14} />
            <input
              ref={box}
              aria-label="搜索会话"
              placeholder="搜索会话、模型或项目"
              value={query}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                  type("");
                  box.current?.blur();
                }
              }}
            />
            {query ? (
              <button
                className="icon-button"
                aria-label="清空搜索"
                onClick={() => {
                  type("");
                  box.current?.focus();
                }}
              >
                <X size={13} />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </div>
        </div>
      </div>
      <div className="desk-list">
        <div className="desk-lanes" role="group" aria-label="会话状态">
          {(Object.keys(lanes) as Lane[]).map((v) => (
            <button key={v} aria-pressed={v === view} onClick={() => choose(v)}>
              {lanes[v]}
              <b className={counts[v] ? v : ""}>{counts[v]}</b>
            </button>
          ))}
        </div>
        {visible.map((r) => (
          <SessionRow
            key={taskKey(r)}
            r={r}
            at={s?.generatedAt}
            open={open}
            send={send}
            inspect={inspect}
            focus={() =>
              selectFolder(active === folderKey(r) ? "" : folderKey(r))
            }
          />
        ))}
        {!visible.length && (
          <div className="desk-empty">
            <Inbox size={22} />
            {query || active
              ? "没有符合条件的会话"
              : view === "attention"
                ? "暂时没有需要处理的会话"
                : view === "running"
                  ? "当前没有执行中的会话"
                  : view === "recent"
                    ? "暂无最近结束或空闲的会话"
                    : "还没有会话记录，开始对话后将在这里显示。"}
            {(query || active || view !== "all") && (
              <button
                onClick={() => {
                  type("");
                  selectFolder("");
                  choose("all");
                }}
              >
                查看全部会话
              </button>
            )}
          </div>
        )}
        {more > 0 && (
          <button className="more-rows" onClick={() => extend(limit + 20)}>
            查看更多会话 · 还剩 {more} 条
          </button>
        )}
      </div>
      {relay && (
        <RelaySheet
          target={relay}
          s={s}
          open={open}
          close={() => send(undefined)}
        />
      )}
      {inspected && (
        <UsageSheet row={inspected} close={() => inspect(undefined)} />
      )}
    </section>
  );
}
