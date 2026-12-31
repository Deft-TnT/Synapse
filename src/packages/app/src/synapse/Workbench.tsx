import { useMemo, useState } from "react";
import type { Snapshot } from "@agent-hud/protocol";
import {
  CheckCheck,
  Folder,
  HardDrive,
  Plus,
  Search,
  Sunrise,
  RefreshCw,
  List,
  ChartNoAxesColumn,
} from "lucide-react";

import { Row, ProjectLinks } from "./WorkRows";
import type { Receipt } from "./task-feed";
import type { Relay } from "./relay";
import { type Open } from "./agent-icon";
import {
  awayRows,
  isIssue,
  nextCursor,
  folderKey,
  projects,
  localMatches,
  type Cursor,
  type Launch,
} from "./workbench-state";
import { DirectSheet } from "./DirectSheet";
import { DeskReport } from "./DeskReport";
import { Spend } from "./Spend";

const tabs = [
  ["away", "离开后", Sunrise],
  ["projects", "按项目", Folder],
  ["usage", "用量", ChartNoAxesColumn],
  ["history", "全部记录", List],
] as const;
type View = (typeof tabs)[number][0];
const cursorKey = "synapse.workbench.read.v2";
function readCursor(): Cursor {
  try {
    const m = JSON.parse(localStorage.getItem(cursorKey) || "null");
    if (Number.isSafeInteger(m?.seq) && Number.isSafeInteger(m?.at)) return m;
  } catch {}
  return { seq: 0, at: 0 };
}
type Props = {
  rows: Receipt[];
  s: Snapshot | null;
  open: Open;
  send: (r: Relay) => void;
  refresh: () => void;
  error: string;
  children: React.ReactNode;
};
export function Workbench({
  rows,
  s,
  open,
  send,
  refresh,
  error,
  children,
}: Props) {
  const [view, tab] = useState<View>("away"),
    [path, folder] = useState(""),
    [needle, query] = useState("");
  const [cursor, setCursor] = useState(readCursor),
    [selected, choose] = useState(""),
    [launch, ask] = useState<Launch>();
  const [feedback, tell] = useState(""),
    [submitted, track] = useState(""),
    [focus, only] = useState(false);
  const paths = useMemo(() => projects(rows, s), [rows, s]);
  const away = useMemo(() => awayRows(rows, cursor), [rows, cursor]);
  const source = view === "away" ? away : rows;
  const filtered = source.filter(
    (r) => !path || folderKey(r.project) === folderKey(path),
  );
  const result = localMatches(filtered, needle);
  const attention = result.filter(isIssue);
  const other = result.filter((r) => !isIssue(r));
  const current =
    (focus ? attention : result).find((r) => r.id === selected) ||
    attention[0] ||
    (!focus ? other[0] : undefined);
  const go = (next: View) => {
    tab(next);
    only(false);
    query("");
    tell("");
    track("");
    if (next === "away") folder("");
    if (next === "projects" && !path) folder(paths[0] || "");
  };
  const show = (id: string, sent = false) => {
    const found = rows.find((r) => r.id === id);
    go("projects");
    folder(found?.project || "");
    choose(id);
    ask(undefined);
    if (sent) {
      track(id);
      refresh();
    }
  };
  const mark = () => {
    const m = nextCursor(rows, cursor);
    try {
      localStorage.setItem(cursorKey, JSON.stringify(m));
      setCursor(m);
      only(false);
      tell("已标记本次更新。尚未解决的任务会继续保留。");
    } catch {
      tell("无法保存阅读位置。");
    }
  };
  const group = (title: string, items: Receipt[]) =>
    items.length > 0 && (
      <section>
        <h3>
          {title} <span>{items.length}</span>
        </h3>
        {items.map((r) => (
          <Row
            r={r}
            key={r.id}
            selected={r.id === current?.id}
            choose={choose}
          />
        ))}
      </section>
    );
  const status =
    submitted && !rows.some((r) => r.id === submitted)
      ? "已提交，正在核实客户端回执。无需重复发送。"
      : feedback;
  const launchPath =
    path ||
    (selected === current?.id ? current.project : "") ||
    (paths.length === 1 ? paths[0] : "");
  const completed = away.filter((r) => r.state === "COMPLETED").length;
  const pending = away.filter(isIssue).length;
  return (
    <>
      <div className="work-head">
        <nav aria-label="协作视图">
          {tabs.map(([id, name, Glyph]) => (
            <button key={id} aria-pressed={view === id} onClick={() => go(id)}>
              <Glyph size={14} />
              {name}
            </button>
          ))}
        </nav>
        <button
          className="work-primary"
          onClick={() => ask({ path: launchPath })}
        >
          <Plus size={15} />
          选择处理方式
        </button>
      </div>
      {view === "history" ? (
        children
      ) : (
        <section className="workbench">
          <header className="work-line">
            <div>
              <h1>
                {view === "away"
                  ? pending
                    ? "有 " + pending + " 件事等你处理"
                    : away.length
                      ? "离开后的进展"
                      : "都看完了"
                  : view === "projects"
                    ? "项目工作台"
                    : "用量与提醒"}
              </h1>
              <p className="fine">
                {view === "away"
                  ? (cursor.at ? "上次查看后" : "已有记录") +
                    " · " +
                    completed +
                    " 项已完成 · " +
                    new Set(
                      away.map((r) => folderKey(r.project)).filter(Boolean),
                    ).size +
                    " 个项目"
                  : view === "projects"
                    ? "同一文件夹的对话、交接与执行结果"
                    : "按实际会话和执行轮次归属"}
              </p>
            </div>
            <div className="work-actions">
              {view === "away" && away.length > 0 && (
                <button onClick={mark}>
                  <CheckCheck size={14} />
                  标为已读
                </button>
              )}
              <button aria-label="刷新本机记录" onClick={refresh}>
                <RefreshCw size={14} />
              </button>
            </div>
          </header>
          {(error || status) && (
            <p className="fine" role="status">
              {error || status}
            </p>
          )}
          {view !== "away" && (
            <div className="work-line work-picker">
              <select
                value={path}
                aria-label="工作台项目"
                onChange={(e) => {
                  folder(e.target.value);
                  query("");
                  choose("");
                }}
              >
                <option value="">全部项目</option>
                {paths.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              {view === "projects" && (
                <label>
                  <Search size={14} />
                  <input
                    aria-label="搜索本机任务"
                    value={needle}
                    onChange={(e) => query(e.target.value)}
                    placeholder="搜索测试、标题或报告"
                  />
                </label>
              )}
            </div>
          )}
          {view === "usage" ? (
            <Spend rows={filtered} all={rows} choose={show} />
          ) : (
            <>
              {view === "projects" && path && (
                <ProjectLinks path={path} s={s} open={open} />
              )}
              {!result.length ? (
                <section className="empty-panel">
                  <HardDrive size={24} />
                  <h2>
                    {needle
                      ? "没有匹配的记录"
                      : view === "away"
                        ? "暂无新进展"
                        : "此项目暂无交接"}
                  </h2>
                  <p>查询本机记录不会调用模型。需要新答复时可选择只问一端。</p>
                  <button onClick={() => ask({ path: launchPath })}>
                    查记录或提问
                  </button>
                </section>
              ) : (
                <div className="work-grid">
                  <div className="work-index">
                    <div className="work-box">
                      <div className="work-tabs">
                        <button
                          aria-pressed={!focus}
                          onClick={() => only(false)}
                        >
                          全部 {result.length}
                        </button>
                        <button aria-pressed={focus} onClick={() => only(true)}>
                          等我处理 {attention.length}
                        </button>
                      </div>
                      {group("需要处理", attention)}
                      {!focus && group("其他进展", other)}
                      {focus && !attention.length && (
                        <p className="fine">没有要处理的记录</p>
                      )}
                    </div>
                    <p className="fine">
                      <HardDrive size={13} />
                      从本机记录整理，未调用模型
                    </p>
                  </div>
                  {current && (
                    <DeskReport
                      key={current.id + "-" + current.pass}
                      r={current}
                      rows={rows}
                      open={open}
                      relay={send}
                      ask={ask}
                      choose={(id) => show(id)}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}
      {launch && (
        <DirectSheet
          {...{ rows, paths, show, launch }}
          close={() => ask(undefined)}
        />
      )}
    </>
  );
}
