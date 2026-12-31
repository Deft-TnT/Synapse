import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowUpRight, GripVertical, FolderClosed } from "lucide-react";
import type { Snapshot } from "@agent-hud/protocol";
import { Icon, type Open } from "./agent-icon";
import { Quotas } from "./QuotaCard";
import { useLayout, useStripPointer } from "./surface-layout";
import { sessionTitle } from "./privacy";
import { desktopReady, update } from "./preferences";
import { activity, folder, basename, agentName } from "./session-desk";
import {
  shownAgents,
  status,
  taskKey,
  tasks,
  turns,
  needsInput,
  duration,
  type Preferences,
  type Point,
} from "./state";

type PanelProps = { id: string; s: Snapshot | null; open: Open };
function ActivityPanel({ id, s, open }: PanelProps) {
  const enabled = s?.providers.some((r) => r.id === id && r.enabled);
  const [tone, label] = status(s, id);
  const current = enabled ? tasks(s, id) : [];
  const rows = current.length
    ? current
    : enabled
      ? turns(s, id)
          .filter((r) => r.state !== "unverified")
          .slice(0, 1)
      : [];
  return (
    <>
      <header>
        <Icon id={id} />
        <h2>{agentName(id)}</h2>
        <span className={"peek-status " + tone}>
          {current.length > 1 && tone === "running"
            ? current.length + " 项进行中"
            : label}
        </span>
      </header>
      {rows.length > 0 && (
        <section
          className="peek-list"
          aria-label={current.length ? "活动任务" : "最近会话"}
        >
          {rows.map((r) => {
            const meta = folder(r);
            const title =
              sessionTitle(r.title) || basename(meta) || "未命名会话";
            const elapsed = duration(
              r.liveFacts?.turnStartedAt,
              s?.generatedAt,
            );
            return (
              <button
                key={taskKey(r)}
                className="task peek-link"
                aria-label={"打开会话 " + title}
                onClick={() => open(id, r)}
              >
                <strong>{title}</strong>
                <ArrowUpRight size={14} />
                <small>
                  <span className={needsInput(r) ? "waiting" : ""}>
                    {current.length ? activity(r) : "最近会话"}
                  </span>
                  {meta && meta !== "暂不可用" && (
                    <span className="peek-project" aria-label={meta}>
                      <FolderClosed size={11} strokeWidth={1.7} />
                      {basename(meta)}
                    </span>
                  )}
                  {current.length > 0 && r.liveFacts?.turnStartedAt && (
                    <time>{elapsed}</time>
                  )}
                </small>
              </button>
            );
          })}
        </section>
      )}
      <Quotas s={s} id={id} />
    </>
  );
}
export function Strip({
  p,
  s,
  open,
}: {
  p: Preferences;
  s: Snapshot | null;
  open: Open;
}) {
  const list = shownAgents(p),
    width = 20 + list.length * 40;
  const [hover, setHover] = useState(""),
    [leaving, setLeaving] = useState(false);
  const active = list.find((a) => a.id === hover);
  const panel = useRef<HTMLDivElement>(null),
    drag = useRef(false);
  const [height, setHeight] = useState(0);
  // Expand the native host once before the card grows. Keep the extra space
  // until a shrinking card settles instead of resizing Win32 on every frame.
  const [reserved, reserve] = useState(0);
  const room = Math.max(height, reserved);
  useLayoutEffect(() => {
    if (
      !height ||
      height >= reserved ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      reserve(height);
      return;
    }
    const later = window.setTimeout(() => reserve(height), 195);
    return () => window.clearTimeout(later);
  }, [height, reserved]);
  const { layout, ready } = useLayout(
    p,
    !!active && !!room,
    desktopReady() && !!list.length,
    room || undefined,
  );
  const pending = useRef<number | undefined>(undefined),
    leaveTimer = useRef<number | undefined>(undefined),
    finish = useRef<number | undefined>(undefined);
  const clearExit = () => {
    window.clearTimeout(leaveTimer.current);
    window.clearTimeout(finish.current);
    setLeaving(false);
  };
  const reset = () => {
    window.clearTimeout(pending.current);
    clearExit();
    setHover("");
    setHeight(0);
  };
  const choose = (id: string, now = false) => {
    window.clearTimeout(pending.current);
    clearExit();
    if (drag.current || id === hover) return;
    if (now) setHover(id);
    else
      pending.current = window.setTimeout(
        () => {
          if (!drag.current) setHover(id);
        },
        hover ? 66 : 135,
      );
  };
  const point = useStripPointer(choose, reset);
  const exit = () => {
    window.clearTimeout(pending.current);
    window.clearTimeout(leaveTimer.current);
    if (!hover || leaving) return;
    leaveTimer.current = window.setTimeout(() => {
      setLeaving(true);
      finish.current = window.setTimeout(
        reset,
        window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 125,
      );
    }, 165);
  };
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    // Measure a full-width panel before opening the native window. The icon
    // stays pinned on both edges while Chromium applies the single resize.
    const measure = () => setHeight(Math.min(330, node.offsetHeight + 12));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active?.id]);
  useEffect(() => {
    if (!active && hover) reset();
  }, [active, hover]);
  useEffect(
    () => () => {
      for (const timer of [pending, leaveTimer, finish])
        window.clearTimeout(timer.current);
    },
    [],
  );
  const startDrag = async (e: React.PointerEvent) => {
    if (e.button !== 0 || !isTauri()) return;
    e.preventDefault();
    drag.current = true;
    reset();
    try {
      if (active)
        await invoke("surface_layout", {
          anchor: p.anchor,
          count: list.length,
          expanded: false,
          visible: true,
          topmost: p.topmost,
        });
      await getCurrentWindow().startDragging();
      const position = await invoke<Point>("finish_strip_drag");
      update({ anchor: { x: position.x, y: position.y } });
    } finally {
      drag.current = false;
    }
  };
  if (!list.length) return null;
  const offset = layout?.expandedLeft ?? layout?.rowLeft ?? 0;
  const slot = list.findIndex((a) => a.id === hover);
  const tip = offset + 37 + slot * 40;
  return (
    <div
      className={
        "strip-surface " +
        (active ? "expanded " : "") +
        (layout?.above ? "above" : "below")
      }
      onPointerEnter={clearExit}
      onPointerLeave={exit}
      onBlur={(e) => {
        if (
          !e.currentTarget.contains(e.relatedTarget) &&
          !e.currentTarget.matches(":hover")
        )
          exit();
      }}
    >
      <div
        className="bar"
        style={{
          marginLeft: "clamp(0px, 100vw - " + width + "px, " + offset + "px)",
          width,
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
        {active && (
          <span
            aria-hidden
            className="strip-selection"
            style={{ transform: "translateX(" + slot * 40 + "px)" }}
          />
        )}
        {list.map((a) => {
          const count = s?.providers.some((r) => r.id === a.id && r.enabled)
            ? tasks(s, a.id).length
            : 0;
          const [tone, label] = status(s, a.id);
          return (
            <button
              key={a.id}
              className={"agent-button " + tone}
              aria-label={a.name + " · " + label}
              aria-expanded={hover === a.id}
              onPointerEnter={(e) => point(e, a.id, true)}
              onPointerMove={(e) => point(e, a.id, false)}
              onPointerLeave={() => window.clearTimeout(pending.current)}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible"))
                  choose(a.id, true);
              }}
              onClick={() => open(a.id)}
            >
              <Icon id={a.id} />
              {count > 1 ? <b>{count > 99 ? "99+" : count}</b> : <i />}
            </button>
          );
        })}
      </div>
      {active && (
        <article
          className="hover-card"
          aria-label={active.name + " 详情"}
          onPointerEnter={clearExit}
          data-show={ready && !leaving}
          data-ready={ready}
          style={{
            height: height ? height - 10 : undefined,
            transformOrigin: tip + "px " + (layout?.above ? "bottom" : "top"),
          }}
        >
          <div ref={panel} className="peek-body" key={active.id}>
            <ActivityPanel id={active.id} s={s} open={open} />
          </div>
        </article>
      )}
    </div>
  );
}
