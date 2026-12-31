import { HardDrive } from "lucide-react";
import type { Receipt } from "./task-feed";
import { topic } from "./workbench-state";
import { agentName } from "./session-desk";
export function SearchHits({
  matches,
  show,
}: {
  matches: Receipt[];
  show: (id: string, sent: boolean) => void;
}) {
  return (
    <div className="local-hits">
      <p className="fine">
        <HardDrive size={14} />
        找到 {matches.length} 条本机记录。不会联网、派发或自动改用模型。
      </p>
      {matches.map((r) => (
        <button key={r.id} onClick={() => show(r.id, false)}>
          <strong>{topic(r)}</strong>
          <small>{agentName(r.to.client)}</small>
        </button>
      ))}
    </div>
  );
}

export function RepeatAnswer({
  existing,
  busy,
  show,
}: {
  existing: Receipt;
  busy: boolean;
  show: (id: string, sent: boolean) => void;
}) {
  return (
    <aside className="repeat-answer">
      <span>
        {agentName(existing.to.client)} 在{" "}
        {new Date(existing.at).toLocaleString("zh-CN", { hour12: false })}{" "}
        已回答过相同问题。项目之后可能有变化。
      </span>
      <button disabled={!!busy} onClick={() => show(existing.id, false)}>
        看原答复，不再调用
      </button>
    </aside>
  );
}
