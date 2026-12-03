import { useEffect, useLayoutEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { brand } from "./Settings";
import { update } from "./preferences";
import { checkUpdate } from "./SoftwareUpdate";
import type { Preferences } from "./state";

const savedTab = "synapse.desktop.tab";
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
  useLayoutEffect(() => {
    if (main && isTauri()) {
      // Allow the first DOM and styles to commit before revealing the HWND.
      const frame = requestAnimationFrame(
        () => void invoke("synapse_main_ready"),
      );
      return () => cancelAnimationFrame(frame);
    }
  }, [main]);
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
      if (!event.ctrlKey || event.altKey || event.metaKey || event.repeat)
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
