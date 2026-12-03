import { summary } from "./privacy";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { GripVertical, X } from "lucide-react";
import type { Snapshot } from "@agent-hud/protocol";
import { Icon, Quotas, TaskRows, type Open } from "./Monitor";
import {
  agents,
  completionKey,
  completions,
  duration,
  shownAgents,
  status,
  tasks,
  unknown,
  type Completion,
  type Point,
  type Preferences,
} from "./state";
import { desktopReady, update } from "./preferences";

interface Layout {
  anchor: Point;
  rowLeft: number;
  above: boolean;
}
type Props = { p: Preferences; s: Snapshot | null; open: Open };
function useLayout(p: Preferences, expanded: boolean, visible: boolean) {
  const [layout, setLayout] = useState<Layout | null>(null),
    [display, rerun] = useState(0);
  const pending = useRef(Promise.resolve());
  const count = shownAgents(p).length;
  useEffect(() => {
    if (!isTauri()) return;
    let inactive = false;
    pending.current = pending.current
      .catch(() => {})
      .then(async () => {
        if (inactive) return;
        const result = await invoke<Layout | null>("surface_layout", {
          anchor: p.anchor,
          count,
          expanded,
          visible,
          topmost: p.topmost || document.body.dataset.surface === "notice",
        });
        if (!inactive) setLayout(result);
      })
      .catch((e) => console.error("Surface layout", e));
    return () => {
      inactive = true;
    };
  }, [p.anchor?.x, p.anchor?.y, count, expanded, visible, p.topmost, display]);
  useEffect(() => {
    if (!isTauri()) return;
    const un = getCurrentWindow().onScaleChanged(() => rerun((x) => x + 1));
    // Display removal need not change DPI. Reconcile geometry even if no client emits new data.
    const timer = setInterval(() => rerun((x) => x + 1), 15000);
    return () => {
      clearInterval(timer);
      void un.then((f) => f());
    };
  }, []);
  return layout;
}
export function Strip({ p, s, open }: Props) {
  const list = shownAgents(p),
    [hover, setHover] = useState<string | null>(null);
  const active = list.find((a) => a.id === hover);
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const layout = useLayout(p, !!active, desktopReady() && !!list.length);
  const drag = useRef(false);
  const cancel = () => clearTimeout(hide.current);
  useEffect(() => {
    if (!active) setHover(null);
  }, [active]);
  useEffect(() => {
    return () => clearTimeout(hide.current);
  }, []);
  const startDrag = async (e: React.PointerEvent) => {
    if (e.button !== 0 || !isTauri()) return;
    e.preventDefault();
    cancel();
    drag.current = true;
    const win = getCurrentWindow();
    try {
      // Collapse at the same icon anchor before handing the native move loop to Windows.
      if (active) {
        await invoke("surface_layout", {
          anchor: p.anchor,
          count: list.length,
          expanded: false,
          visible: true,
          topmost: p.topmost,
        });
        setHover(null);
      }
      await win.startDragging();
      const position = await invoke<Point>("finish_strip_drag");
      update({ anchor: { x: position.x, y: position.y } });
    } finally {
      drag.current = false;
    }
  };
  if (!list.length) return null;
  return (
    <div
      className={
        "strip-surface " +
        (active ? "expanded " : "") +
        (layout?.above ? "above" : "below")
      }
      onPointerEnter={cancel}
      onPointerLeave={() => {
        cancel();
        hide.current = setTimeout(() => setHover(null), 220);
      }}
    >
      <div
        className="bar"
        style={{
          marginLeft: layout?.rowLeft ?? 0,
          width: 20 + list.length * 40,
        }}
      >
        <button
          className="grip"
          aria-label="拖动悬浮条"
          title="拖动悬浮条"
          onPointerDown={startDrag}
        >
          <GripVertical size={12} />
        </button>
        {list.map((a) => {
          const count = tasks(s, a.id).filter(
              (r) => r.state === "running",
            ).length,
            [tone, label] = status(s, a.id);
          return (
            <button
              className={"agent-button " + tone}
              key={a.id}
              aria-label={a.name + " · " + label}
              onPointerEnter={() => {
                cancel();
                if (!drag.current) setHover(a.id);
              }}
              onFocus={() => setHover(a.id)}
              onClick={() => open(a.id)}
            >
              <Icon id={a.id} />
              {count > 1 ? <b>{count}</b> : <i />}
            </button>
          );
        })}
      </div>
      {active && (
        <article className="hover-card">
          <header>
            <Icon id={active.id} />
            <h2>{active.name}</h2>
            <small>{status(s, active.id)[1]}</small>
          </header>
          <Quotas s={s} id={active.id} />
          <TaskRows s={s} id={active.id} open={open} />
        </article>
      )}
    </div>
  );
}
const outcomes: Record<string, string> = {
  RESULT_RECEIVED: "开发阶段完成",
  COMPLETED: "整体协作完成",
  DELIVERY_UNCERTAIN: "交付待确认",
  FAILED: "协作失败",
  PAUSED: "协作已暂停",
  QUOTA_EXHAUSTED: "额度已耗尽",
  CLIENT_OFFLINE: "客户端离线",
  completed: "执行完成",
  failed: "执行失败",
  interrupted: "执行中断",
  closed: "会话已关闭",
  limited: "额度受限",
};
export function Notice({ p, s, open }: Props) {
  const [queue, setQueue] = useState<Completion[]>([]);
  const boot = useRef(Date.now());
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!s) return;
    const fresh: Completion[] = [];
    for (const c of completions(s)) {
      const k = completionKey(c);
      if (Date.parse(c.at) < boot.current || seen.current.has(k)) continue;
      seen.current.add(k);
      if (p.notify) fresh.push(c);
    }
    if (fresh.length) setQueue((q) => [...q, ...fresh]);
    if (!p.notify) setQueue((q) => (q.length ? [] : q));
  }, [s?.sessions, s?.islandEvents, p.notify]);
  const cursor = useRef(0);
  useEffect(() => {
    if (!isTauri()) return;
    let live = true,
      busy = false;
    const read = async () => {
      if (busy) return;
      busy = true;
      try {
        type Event = {
          seq: number;
          task_id: string;
          state: string;
          at: number;
          started_at?: number;
          project: string;
          title: string;
          executor: { client: string; sessionId: string };
        };
        const events = await invoke<Event[]>("collaboration_events", {
          since: boot.current,
          cursor: cursor.current,
        });
        if (!live || !events.length) return;
        cursor.current = events[events.length - 1].seq;
        if (p.notify)
          setQueue((q) => [
            ...q,
            ...events.map((e) => ({
              id: e.task_id + "-" + e.seq,
              source: e.executor.client,
              sessionId: e.executor.sessionId,
              turnId: undefined,
              outcome: e.state,
              at: new Date(e.at).toISOString(),
              startedAt: e.started_at
                ? new Date(e.started_at).toISOString()
                : undefined,
              title: e.title,
              project: e.project,
            })),
          ]);
      } catch {
        /* Retry the same cursor when the host returns. */
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = setInterval(read, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [p.notify]);
  const item = p.notify ? queue[0] : null;
  useLayout(p, false, !!item);
  const next = useCallback(() => setQueue((q) => q.slice(1)), []);
  useEffect(() => {
    if (!item) return;
    const id = setTimeout(next, p.timeout * 1000);
    return () => clearTimeout(id);
  }, [item, p.timeout, next]);
  if (!item) return null;
  return (
    <article className="notice">
      <header>
        <div className="icon-tile">
          <Icon id={item.source} />
        </div>
        <div>
          <small>{agents.find((a) => a.id === item.source)?.name}</small>
          <h2>{outcomes[item.outcome] ?? unknown}</h2>
        </div>
        <button
          className="icon-button jump"
          onClick={next}
          aria-label="关闭通知"
        >
          <X size={14} />
        </button>
      </header>
      <strong>
        {p.privateNotices ? "任务状态已更新" : summary(item.title) || unknown}
      </strong>
      {!p.privateNotices && (
        <small className="mono">{summary(item.project)}</small>
      )}
      <div className="notice-foot">
        <small>耗时 {duration(item.startedAt, item.at)}</small>
        <button
          disabled={!item.sessionId}
          onClick={() => {
            open(item.source, item.sessionId);
            next();
          }}
        >
          查看会话 ↗
        </button>
      </div>
    </article>
  );
}
