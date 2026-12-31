import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { shownAgents, type Preferences, type Point } from "./state";
interface Layout {
  anchor: Point;
  rowLeft: number;
  expandedLeft: number;
  above: boolean;
}
export function useLayout(
  p: Preferences,
  expanded: boolean,
  visible: boolean,
  detailHeight?: number,
) {
  const [layout, setLayout] = useState<Layout | null>(null),
    [display, rerun] = useState(0);
  const [opened, setOpened] = useState(false);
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
          detailHeight,
          visible,
          topmost: p.topmost || document.body.dataset.surface === "notice",
        });
        if (!inactive) {
          setLayout(result);
          setOpened(!!result && expanded);
        }
      })
      .catch((e) => console.error("Surface layout", e));
    return () => {
      inactive = true;
    };
  }, [
    p.anchor?.x,
    p.anchor?.y,
    count,
    expanded,
    visible,
    p.topmost,
    display,
    detailHeight,
  ]);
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
  return { layout, ready: !isTauri() || opened };
}

// When an expanded native window shrinks around a stationary cursor, WebView2
// can send another pointerover. Dismissing with Escape must survive this resize.
// Only the strip WebView listens, never the desktop or other applications.
export function useStripPointer(
  choose: (id: string) => void,
  reset: () => void,
) {
  const last = useRef<Point | null>(null);
  const dismissed = useRef<Point | null>(null);
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      dismissed.current = last.current;
      reset();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [reset]);
  return (event: React.PointerEvent, id: string, entering: boolean) => {
    const x = event.screenX,
      y = event.screenY;
    const at = dismissed.current;
    if (at && Math.abs(x - at.x) < 3 && Math.abs(y - at.y) < 3) return;
    last.current = { x, y };
    dismissed.current = null;
    if (entering || at) choose(id);
  };
}
