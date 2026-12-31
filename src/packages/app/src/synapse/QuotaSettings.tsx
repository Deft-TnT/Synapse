import type { Snapshot } from "@agent-hud/protocol";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useState, useEffect } from "react";

function AgyPath() {
  const [path, set] = useState(""),
    [message, tell] = useState(""),
    [busy, wait] = useState(true);
  const read = (v?: string) =>
    invoke<{ path: string | null; missing: boolean }>(
      "collaboration_settings",
      {
        agent: "antigravity",
        action: "agy_path",
        ...(v === undefined ? {} : { values: { path: v } }),
      },
    );
  useEffect(() => {
    let active = true;
    void read()
      .then((r) => {
        if (!active) return;
        set(r.path || "");
        if (r.missing) tell("已保存的路径不可用，请选择其他位置或清空后保存。");
      })
      .catch((e) => {
        if (active) tell(String(e));
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const save = async () => {
    wait(true);
    try {
      const r = await read(path);
      set(r.path || "");
      tell(
        (r.path ? "已保存 CLI 路径。" : "已恢复自动查找。") +
          "请重载已连接的 MCP 服务后再派发。",
      );
    } catch (e) {
      tell(String(e));
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <div className="setting-row">
        <label className="agy-path">
          反重力 CLI 路径
          <input
            placeholder="留空自动查找 agy.exe"
            value={path}
            disabled={busy}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <button disabled={busy} onClick={save}>
          保存路径
        </button>
      </div>
      <p className="hint">
        可填写官方 agy.exe
        的完整路径。监控面板的「读取额度」仅在点击时运行，不受自动刷新周期影响。
      </p>
      {message && <p role="status">{message}</p>}
    </>
  );
}
export function QuotaSettings({
  s,
  busy,
  setIntervalMinutes,
  connectAgy,
}: {
  s: Snapshot | null;
  busy: boolean;
  setIntervalMinutes: (value: number) => void;
  connectAgy: (paths: string[]) => void;
}) {
  return (
    <section className="settings-group">
      <h3>额度更新</h3>
      <div className="setting-row">
        <span>自动刷新周期</span>
        <select
          aria-label="额度自动刷新周期"
          disabled={!s || busy}
          value={s?.settings.quotaRefreshMinutes ?? 3}
          onChange={(e) => setIntervalMinutes(Number(e.target.value))}
        >
          {[1, 3, 5, 10].map((n) => (
            <option key={n} value={n}>
              {n} 分钟
            </option>
          ))}
        </select>
      </div>
      <div className="setting-row">
        <span>Antigravity 官方 agy CLI 状态行</span>
        <input
          type="checkbox"
          aria-label="连接 agy CLI 状态行"
          checked={!!s?.settings.antigravityCliSettings?.length}
          disabled={!s || busy || s.mode === "demo"}
          onChange={() =>
            connectAgy(
              s?.settings.antigravityCliSettings?.length
                ? []
                : ["~/.gemini/antigravity-cli/settings.json"],
            )
          }
        />
      </div>
      {s &&
        s.mode !== "demo" &&
        isTauri() &&
        navigator.platform.startsWith("Win") && <AgyPath />}
    </section>
  );
}
