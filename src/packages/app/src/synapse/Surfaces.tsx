import { summary, sessionTitle } from "./privacy";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useLayout } from "./surface-layout";
export { Strip } from "./Strip";
import { X } from "lucide-react";
import type { Snapshot } from "@agent-hud/protocol";
import { Icon, type Open } from "./Monitor";
import {
  agents,
  completionKey,
  completions,
  duration,
  unknown,
  type Completion,
  type Preferences,
} from "./state";

type Props = { p: Preferences; s: Snapshot | null; open: Open };
const outcomes: Record<string, string> = {
  RESULT_RECEIVED: "开发阶段完成",
  WAITING_APPROVAL: "协作等待授权",
  AWAITING_RECEIVER: "打开协作任务，复制指定对话领取指令",
  REVISION_REQUIRED: "审计需要修改",
  COMPLETED: "整体协作完成",
  DELIVERY_UNCERTAIN: "交付待确认",
  FAILED: "协作失败",
  PAUSED: "协作已暂停",
  QUOTA_EXHAUSTED: "额度已耗尽",
  CLIENT_OFFLINE: "客户端离线",
  completed: "执行完成",
  failed: "执行失败",
  interrupted: "执行中断",
  closed: "会话已关闭",
  limited: "额度受限",
};
export function Notice({ p, s, open }: Props) {
  const native = isTauri();
  const [current, setCurrent] = useState<Completion | null>(null);
  const [preview, setPreview] = useState<Completion[]>([]);
  const boot = useRef(Date.now());
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (native || !s) return;
    const fresh = completions(s).filter((row) => {
      const key = completionKey(row);
      if (Date.parse(row.at) < boot.current || seen.current.has(key))
        return false;
      seen.current.add(key);
      return p.notify;
    });
    if (fresh.length) setPreview((previous) => [...previous, ...fresh]);
    else if (!p.notify)
      setPreview((previous) => (previous.length ? [] : previous));
  }, [native, s, p.notify]);
  const item = p.notify ? (native ? current : preview[0]) : null;
  const next = useCallback(() => {
    if (!native) {
      setPreview((previous) => previous.slice(1));
      return;
    }
    if (!current) return;
    void invoke<Completion | null>("synapse_notice", { dismiss: current.id })
      .then(setCurrent)
      .catch(console.error);
  }, [current, native]);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const read = () =>
      invoke<Completion | null>("synapse_notice")
        .then((v) => {
          if (alive) setCurrent(v);
        })
        .catch(console.error);
    const subscription = listen("synapse:notice", () => void read());
    void subscription.then(read);
    return () => {
      alive = false;
      void subscription.then((unlisten) => unlisten());
    };
  }, []);
  useLayout(p, false, !!item);
  useEffect(() => {
    if (!item) return;
    const id = setTimeout(next, p.timeout * 1000);
    return () => clearTimeout(id);
  }, [item, p.timeout, next]);
  if (!item) return null;
  const privateNotice = p.privateNotices || item.hideDetails;
  return (
    <article className="notice">
      <header>
        <div className="icon-tile">
          <Icon id={item.source} />
        </div>
        <div>
          <small>{agents.find((a) => a.id === item.source)?.name}</small>
          <h2>{outcomes[item.outcome] ?? unknown}</h2>
        </div>
        <button
          className="icon-button jump"
          onClick={next}
          aria-label="关闭通知"
        >
          <X size={14} />
        </button>
      </header>
      <strong>
        {privateNotice ? "任务状态已更新" : sessionTitle(item.title) || unknown}
      </strong>
      {!privateNotice && (
        <small className="mono">{summary(item.project)}</small>
      )}
      <div className="notice-foot">
        <small>耗时 {duration(item.startedAt, item.at)}</small>
        <button
          disabled={!item.sessionId}
          onClick={() => {
            open(item.source, item.sessionId);
            next();
          }}
        >
          查看会话 ↗
        </button>
      </div>
    </article>
  );
}
