import { useSyncExternalStore, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { UpdateController, type Release } from "./update-state";
const controller = new UpdateController();
const setting = "synapse.checkUpdatesAtStartup";
const auto = () => localStorage.getItem(setting) !== "false";
export const checkUpdate = () =>
  controller.check(() => invoke<Release>("synapse_update_check"));
let started = false;
export function startupUpdate() {
  if (!started && isTauri()) {
    started = true;
    if (auto()) void checkUpdate();
  }
}
export function SoftwareUpdate() {
  const [enabled, setEnabled] = useState(auto),
    [linkError, setLinkError] = useState("");
  const s = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const messages = {
    idle: "",
    checking: "正在检查更新…",
    current: "当前已是最新版本。",
    unconfigured:
      "尚未配置发布仓库，请在配置 GitHub 仓库与公钥后启用在线更新。",
    installed: "已交给安装程序，更新后将自动重启。",
  };
  const busy = ["checking", "downloading", "installed"].includes(s.status);
  return (
    <>
      <div className="setting-row">
        <label>
          启动时静默检查更新{" "}
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              localStorage.setItem(setting, String(e.target.checked));
            }}
          />
        </label>
        <button
          disabled={busy || !isTauri()}
          onClick={() => void checkUpdate()}
        >
          检查更新
        </button>
      </div>
      <div role="status" aria-live="polite">
        {s.status === "available" ? (
          <>
            <strong>可更新至 v{s.version}</strong>
            <p style={{ whiteSpace: "pre-wrap" }}>
              {s.notes || "本版未附更新说明。"}
            </p>
            <button
              onClick={() =>
                void controller.install(async (version, tick) => {
                  const progress = new Channel<{
                    received: number;
                    total?: number;
                  }>();
                  progress.onmessage = (p) => tick(p.received, p.total);
                  await invoke("synapse_update_install", { version, progress });
                })
              }
            >
              立即更新并重启
            </button>
          </>
        ) : s.status === "downloading" ? (
          <>
            <progress
              aria-label="更新下载进度"
              max={s.total || 1}
              value={s.total ? s.received : undefined}
            />
            <small>已下载 {(s.received / 1048576).toFixed(1)} MB</small>
          </>
        ) : s.status === "error" ? (
          s.message
        ) : (
          messages[s.status]
        )}
      </div>
      {!["unconfigured", "idle"].includes(s.status) && (
        <button
          onClick={() =>
            void invoke("synapse_release_page").catch((e) =>
              setLinkError(String(e)),
            )
          }
        >
          查看发布页
        </button>
      )}
      {linkError && <small>{linkError}</small>}
    </>
  );
}
