import {
  useCallback,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { brand } from "./Settings";
import { update } from "./preferences";
import { checkUpdate } from "./SoftwareUpdate";
import type { Preferences } from "./state";

const savedTab = "synapse.desktop.tab";
const playedKey = "synapse.desktop.intro";
function alreadyIntroduced() {
  return (
    (globalThis as typeof globalThis & { __synapseIntroPlayed?: boolean })
      .__synapseIntroPlayed || sessionStorage.getItem(playedKey) === "yes"
  );
}
const pages = ["monitor", "collaboration", "settings"];
export function initialTab() {
  const tab = localStorage.getItem(savedTab);
  return tab && pages.includes(tab) ? tab : "monitor";
}
export const nextTheme = (theme: Preferences["theme"]) =>
  theme === "system" ? "light" : theme === "light" ? "dark" : "system";

export function useDesktopShell(
  main: boolean,
  tab: string,
  setTab: (value: string) => void,
  refresh: () => Promise<void>,
  theme: Preferences["theme"],
) {
  const workspace = useRef<HTMLElement>(null);
  const storageKey = "synapse.desktop.scroll." + tab;
  const [intro, setIntro] = useState<{ key: number; playing: boolean } | null>(
    () => (main && !alreadyIntroduced() ? { key: 0, playing: false } : null),
  );
  const hideIntro = useCallback(() => setIntro(null), []);
  const replayIntro = useCallback(
    () => setIntro({ key: Date.now(), playing: true }),
    [],
  );
  useLayoutEffect(() => {
    if (!main) return;
    let disposed = false;
    let visibleFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      const shown = isTauri()
        ? invoke<boolean>("synapse_main_ready")
        : Promise.resolve(true);
      void shown
        .then((cold) => {
          if (disposed) return;
          visibleFrame = requestAnimationFrame(() => {
            if (!cold || alreadyIntroduced()) return hideIntro();
            sessionStorage.setItem(playedKey, "yes");
            setIntro({ key: 0, playing: true });
          });
        })
        .catch(hideIntro);
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(visibleFrame);
    };
  }, [main, hideIntro]);
  useLayoutEffect(() => {
    if (main && workspace.current)
      workspace.current.scrollTop = Number(
        localStorage.getItem(storageKey) ?? 0,
      );
  }, [main, storageKey]);
  useEffect(() => {
    if (!main) return;
    localStorage.setItem(savedTab, tab);
    const commands = (event: KeyboardEvent) => {
      if (
        !event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.repeat ||
        document.querySelector("dialog[open]")
      )
        return;
      const key = event.key.toLowerCase();
      const index = Number(key) - 1;
      if (!event.shiftKey && Number.isInteger(index) && pages[index])
        setTab(pages[index]);
      else if (!event.shiftKey && key === "r") void refresh();
      else if (event.shiftKey && key === "t")
        update({ theme: nextTheme(theme) });
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", commands);
    return () => window.removeEventListener("keydown", commands);
  }, [main, tab, setTab, refresh, theme]);
  useEffect(() => {
    if (!main || !isTauri()) return;
    let received = false;
    const open = (page: string | null) => {
      if (page !== "updates" || received) return;
      received = true;
      setTab("settings");
      void checkUpdate();
      requestAnimationFrame(() => {
        document
          .getElementById("synapse-about")
          ?.scrollIntoView({ block: "start" });
        received = false;
      });
    };
    const subscription = listen<string>("settings:page", ({ payload }) =>
      open(payload),
    );
    void subscription
      .then(() => invoke<string | null>("take_settings_page"))
      .then(open);
    return () => {
      void subscription.then((off) => off());
    };
  }, [main, setTab]);
  return {
    workspace,
    intro,
    hideIntro,
    replayIntro,
    saveScroll: () =>
      localStorage.setItem(
        storageKey,
        String(workspace.current?.scrollTop ?? 0),
      ),
  };
}

export function LoadingCards() {
  return (
    <section
      className="startup-skeleton"
      aria-label="正在载入监控数据"
      aria-busy="true"
    >
      <div className="startup-orbit">
        <img src={brand} alt="" />
      </div>
      <div className="startup-cards" aria-hidden="true">
        <div>
          <i />
          <i />
          <i />
        </div>
        <div>
          <i />
          <i />
          <i />
        </div>
      </div>
    </section>
  );
}
