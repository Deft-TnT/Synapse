import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Toggle } from "./Settings";

const title = "派发后自动打开执行会话";

export function AutoOpenSession({
  compact = false,
}: { compact?: boolean } = {}) {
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

  if (compact)
    return (
      <div className="relay-auto">
        <label className="relay-visible">
          <input
            type="checkbox"
            checked={enabled === true}
            disabled={enabled === null || saving}
            onChange={() => void save()}
          />
          派发后自动打开执行会话（全局设置）
        </label>
        {error && <small role="status">{error}</small>}
      </div>
    );
  return (
    <div className="setting-row">
      <div>
        <span>{title}</span>
        <small className="setting-help">
          默认关闭。开启后会切换到执行端。Codex
          在本轮结束并释放对话后打开，便于侧栏载入同目录项目。反重力命令行历史请从「协作任务」打开。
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
