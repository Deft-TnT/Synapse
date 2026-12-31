import { LaunchIntro } from "./LaunchIntro";
import { startupUpdate } from "./SoftwareUpdate";
import { useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  GitPullRequest,
  Minus,
  Settings2,
  Square,
  X,
} from "lucide-react";
import { useDesktopShell, initialTab, LoadingCards } from "./desktop-shell";
import { useWindowActivity } from "../lib/use-window-activity";
import { useHUD } from "../lib/use-hud";
import { usePreferences } from "./preferences";
import { Monitor, type Open } from "./Monitor";
import { ThemePicker } from "./ThemePicker";
import { brand, Settings } from "./Settings";
import { Collaboration } from "./Collaboration";
import { useTaskFeed } from "./task-feed";
import { Strip, Notice } from "./Surfaces";
import "./synapse.css";
import "./refinements.css";
import "./monitor.css";
import "./desk.css";
import "./relay.css";
import "./usage.css";
import "./model-settings.css";
import "./task-result.css";
import "./workspace-styles.css";

const tabs = [
  ["monitor", "监控面板", Activity],
  ["collaboration", "协作任务", GitPullRequest],
  ["settings", "设置", Settings2],
] as const;
export default function App() {
  const surface = new URLSearchParams(location.search).get("surface") || "main";
  document.body.dataset.surface = surface;
  const active = useWindowActivity(surface !== "notice");
  const feed = useTaskFeed(active && surface === "main");
  const p = usePreferences(),
    {
      snapshot: s,
      error,
      refresh,
      act,
      loading,
    } = useHUD({ active: active && (surface !== "notice" || !isTauri()) });
  const [tab, setTab] = useState(initialTab),
    [info, setInfo] = useState(""),
    [busy, setBusy] = useState(false);
  const [version, setVersion] = useState("");
  const shell = useDesktopShell(
    surface === "main",
    tab,
    setTab,
    refresh,
    p.theme,
  );
  useEffect(() => {
    if (surface === "main") startupUpdate();
    if (isTauri() && surface === "main")
      void getVersion()
        .then(setVersion)
        .catch(() => {});
  }, [surface]);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const message = (v: string) => {
    setInfo(v);
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setInfo(""), 5500);
  };
  useEffect(() => {
    const show = (event: Event) =>
      message((event as CustomEvent<string>).detail);
    window.addEventListener("synapse:settings-error", show);
    return () => {
      window.removeEventListener("synapse:settings-error", show);
      clearTimeout(timeout.current);
    };
  }, []);
  useEffect(() => {
    if (!isTauri() || surface !== "main") return;
    const un = listen<string>("synapse:navigation-feedback", (e) =>
      message(e.payload),
    );
    return () => {
      void un.then((f) => f());
    };
  }, [surface]);
  const navigationFeedback = (v: string) => {
    message(v);
    if (isTauri() && surface !== "main")
      void emit("synapse:navigation-feedback", v);
  };
  const open: Open = async (id, session) => {
    try {
      const target = typeof session === "string" ? session : session?.id;
      if (
        surface === "main" &&
        isTauri() &&
        target &&
        id === "antigravity" &&
        s?.mode !== "demo"
      ) {
        const row = s?.sessions.find(
          (r) => r.id === target || r.id === "antigravity:" + target,
        );
        if (
          row?.state === "idle" &&
          (row.clientId === "antigravity-cli" ||
            row.client === "CLI" ||
            row.client === "CLI · exec")
        ) {
          await invoke("collaboration_open_original", { monitoredId: row.id });
          navigationFeedback("已请求在终端打开反重力原对话");
          return;
        }
      }
      const latest = s?.sessions.find(
        (r) => r.source === id && !!r.navigationTarget,
      );
      if (!target && !(latest && (id === "claude" || id === "deepseek"))) {
        const result = (await act("open_client", { source: id })) as {
          opened: boolean;
        };
        if (result.opened) return;
      }
      if (
        !target &&
        !latest &&
        isTauri() &&
        (await invoke<boolean>("client_launcher", {
          action: "open",
          agent: id,
        }))
      )
        return;
      const sid = target || latest?.id;
      if (!sid) {
        navigationFeedback("本地客户端启动入口暂不可用");
        return;
      }
      const result = (await act("open_session", { id: sid })) as {
        action?: string;
        opened: boolean;
      };
      if (result.action === "reveal_transcript")
        navigationFeedback("已显示会话日志，原生会话定位暂不可用");
      else if (
        result.action === "native_session" &&
        ["deepseek", "antigravity"].includes(id)
      )
        navigationFeedback("已请求打开原生客户端，会话定位取决于客户端版本");
      else if (!result.opened) navigationFeedback("原生会话定位暂不可用");
    } catch (e) {
      navigationFeedback(String(e));
    }
  };
  const modify = async (
    method: "set_provider" | "set_setting",
    params: Record<string, unknown>,
  ) => {
    setBusy(true);
    try {
      await act(method, params);
    } catch (e) {
      message(String(e));
    } finally {
      setBusy(false);
    }
  };
  const feedback = info && (
    <div className="feedback" role="status">
      {info}
    </div>
  );
  if (surface === "strip")
    return (
      <>
        <Strip p={p} s={s} open={open} />
        {feedback}
      </>
    );
  if (surface === "notice")
    return (
      <>
        <Notice p={p} s={s} open={open} />
        {feedback}
      </>
    );
  const win = isTauri() ? getCurrentWindow() : null;
  return (
    <>
      <header
        className="titlebar"
        inert={!!shell.intro}
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("button, nav, select")) return;
          // Tauri handles double-clicks on native drag regions.
          if (!(e.target as HTMLElement).hasAttribute("data-tauri-drag-region"))
            void win?.toggleMaximize();
        }}
      >
        <div className="brand" data-tauri-drag-region>
          <img src={brand} alt="" draggable={false} />
          <strong>
            Synapse <span>· 思脉</span>{" "}
            {version && <small>{`v${version}`}</small>}
          </strong>
        </div>
        <nav className="segments" aria-label="主导航">
          {tabs.map(([id, label, I]) => (
            <button
              key={id}
              aria-current={id === tab ? "page" : undefined}
              onClick={() => setTab(id)}
            >
              <I size={14} />
              {label}
              {id === "collaboration" && feed.pending > 0 && (
                <b
                  aria-hidden="true"
                  title={feed.pending + " 条协作需要处理"}
                  className="task-badge"
                >
                  {feed.pending}
                </b>
              )}
            </button>
          ))}
        </nav>
        <div className="drag-space" data-tauri-drag-region />
        <ThemePicker value={p.theme} short />
        <div className="win-controls">
          <button aria-label="最小化" onClick={() => void win?.minimize()}>
            <Minus size={14} />
          </button>
          <button
            aria-label="最大化或还原"
            onClick={() => void win?.toggleMaximize()}
          >
            <Square size={12} />
          </button>
          <button
            aria-label="关闭至托盘"
            onClick={() => {
              if (win) void invoke("synapse_hide_main");
            }}
          >
            <X size={15} />
          </button>
        </div>
      </header>
      <main
        className="workspace"
        inert={!!shell.intro}
        ref={shell.workspace}
        onScroll={shell.saveScroll}
      >
        {error && (
          <div className="error" role="alert">
            采集服务暂不可用 · {error}
          </div>
        )}
        {tab === "monitor" && !s && !error && loading ? (
          <LoadingCards />
        ) : tab === "monitor" ? (
          <Monitor
            s={s}
            open={open}
            busy={loading}
            active={active}
            refresh={() => void refresh()}
          />
        ) : tab === "collaboration" ? (
          <Collaboration
            s={s}
            open={open}
            active={active}
            sequence={feed.revision}
          />
        ) : (
          <Settings
            version={version}
            replayIntro={shell.replayIntro}
            setIntervalMinutes={(value) =>
              void modify("set_setting", { key: "quotaRefreshMinutes", value })
            }
            connectAgy={(value) =>
              void modify("set_setting", {
                key: "antigravityCliSettings",
                value,
              })
            }
            p={p}
            s={s}
            busy={busy}
            setCollaboration={(value) =>
              void modify("set_setting", { key: "agentMessages", value })
            }
            setQuota={(id, level) =>
              void modify("set_setting", {
                key: "quotaReading",
                value: { ...s?.settings.quotaReading, [id]: level },
              })
            }
            setLogin={(v) =>
              void modify("set_setting", { key: "launchAtLogin", value: v })
            }
            setProvider={(id, enabled) =>
              void modify("set_provider", { id, enabled, wholeAgent: true })
            }
          />
        )}
      </main>
      {feedback}
      {shell.intro && (
        <LaunchIntro
          key={shell.intro.key}
          playing={shell.intro.playing}
          onClose={shell.hideIntro}
        />
      )}
    </>
  );
}
