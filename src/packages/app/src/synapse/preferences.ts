import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { key, preferences, resolveTheme, type Preferences } from "./state";

const changed = "synapse:preferences";
type Snapshot = { revision: number; values: Partial<Preferences> };
let revision = -1;
let pending: Partial<Preferences>[] = [];
let writes = Promise.resolve();
let committed: Partial<Preferences> = {};
export const desktopReady = () => !isTauri() || revision >= 0;
const nativeSnapshot = () =>
  preferences({
    getItem: (k) =>
      JSON.stringify(
        (Object.assign({}, committed, ...pending) as Record<string, unknown>)[
          k.slice(key.length)
        ] ??
          (k === key + "theme"
            ? document.documentElement.dataset.synapseTheme
            : null),
      ) ??
      (k === key + "theme"
        ? document.documentElement.dataset.synapseTheme
        : null),
  });
const notify = () => window.dispatchEvent(new Event(changed));
const receive = (s: Snapshot) => {
  if (s.revision < revision) return;
  revision = s.revision;
  committed = s.values;
  notify();
};
export function update(patch: Partial<Preferences>) {
  if (isTauri()) {
    pending.push(patch);
    notify();
    writes = writes.then(async () => {
      try {
        const saved = await invoke<Snapshot>("desktop_preferences", { patch });
        pending = pending.filter((v) => v !== patch);
        receive(saved);
      } catch (e) {
        pending = pending.filter((v) => v !== patch);
        notify();
        window.dispatchEvent(
          new CustomEvent("synapse:settings-error", { detail: String(e) }),
        );
      }
    });
  } else {
    for (const [k, v] of Object.entries(patch))
      localStorage.setItem(key + k, JSON.stringify(v));
    notify();
  }
}
export function usePreferences() {
  const read = () => (isTauri() ? nativeSnapshot() : preferences(localStorage));
  const [p, set] = useState(read);
  const [dark, setDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const reread = () => set(read()),
      m = matchMedia("(prefers-color-scheme: dark)");
    const media = (e: MediaQueryListEvent) => setDark(e.matches);
    m.addEventListener("change", media);
    window.addEventListener(changed, reread);
    if (!isTauri()) window.addEventListener("storage", reread);
    const un = isTauri()
      ? listen<Snapshot>("synapse:desktop-preferences", (e) =>
          receive(e.payload),
        )
      : null;
    let alive = true;
    if (un)
      void un
        .then(() => invoke<Snapshot>("desktop_preferences"))
        .then((s) => {
          if (alive) receive(s);
        })
        .catch(console.error);
    return () => {
      alive = false;
      window.removeEventListener(changed, reread);
      window.removeEventListener("storage", reread);
      m.removeEventListener("change", media);
      void un?.then((f) => f());
    };
  }, []);
  const theme = resolveTheme(p.theme, dark);
  useEffect(() => {
    if (isTauri() && !new URLSearchParams(location.search).has("surface"))
      void invoke("window_appearance", { theme }).catch(console.error);
    // First paint can read this cache before the native revision arrives.
    if (isTauri() && desktopReady())
      localStorage.setItem(key + "theme", JSON.stringify(p.theme));
  }, [p.theme, theme]);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty(
    "--glass-opacity",
    String(p.opacity / 100),
  );
  return p;
}
