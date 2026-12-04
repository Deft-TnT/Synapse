import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Toggle } from "./Settings";

const title = "派发后自动打开执行会话";

export function AutoOpenSession() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const preference = (enabled?: boolean) =>
    invoke<boolean>("collaboration_auto_open_session", { enabled });

  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    void preference()
      .then((value) => {
        if (live) setEnabled(value);
      })
      .catch(() => {
        if (live) setError("暂时无法读取该设置。");
      });
    return () => {
      live = false;
    };
  }, []);

  const save = async () => {
    if (enabled === null || saving) return;
    setSaving(true);
    setError("");
    try {
      setEnabled(await preference(!enabled));
    } catch {
      setError("保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="setting-row">
      <div>
        <span>{title}</span>
        <small className="setting-help">
          开启后，向目标客户端派发或续接任务成功时自动打开对应会话窗口（默认关闭，避免抢占焦点）
        </small>
        {error && <small role="status">{error}</small>}
      </div>
      <Toggle
        label={title}
        checked={enabled === true}
        onChange={() => void save()}
        disabled={enabled === null || saving}
      />
    </div>
  );
}
