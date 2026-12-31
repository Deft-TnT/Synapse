import type { Snapshot } from "@agent-hud/protocol";
import { HardDrive, ArrowRight } from "lucide-react";
import { Icon, type Open } from "./agent-icon";
import { topic, folderKey, shortPath } from "./workbench-state";
import type { Receipt } from "./task-feed";
import { agentName } from "./session-desk";
import { TaskStatus } from "./task-details";
import { sessionTitle } from "./privacy";
export function Row({
  r,
  selected,
  choose,
}: {
  r: Receipt;
  selected: boolean;
  choose: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className="work-item"
      aria-pressed={selected}
      onClick={() => choose(r.id)}
    >
      <span>
        <strong title={topic(r)}>{topic(r)}</strong>
        <time>
          {new Date(r.at).toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
        </time>
      </span>
      <span>
        <span className="work-pair">
          {r.from.client === "synapse" ? (
            <HardDrive size={14} />
          ) : (
            <Icon id={r.from.client} />
          )}
          <ArrowRight size={11} />
          <Icon id={r.to.client} />
          <small title={r.project}>{shortPath(r.project || "")}</small>
        </span>
        <TaskStatus state={r.state} />
      </span>
    </button>
  );
}
export function ProjectLinks({
  path,
  s,
  open,
}: {
  path: string;
  s: Snapshot | null;
  open: Open;
}) {
  const chats =
    s?.sessions.filter(
      (r) =>
        !!folderKey(path) &&
        (folderKey(r.cwd) || folderKey(r.project)) === folderKey(path) &&
        s.providers.some((p) => p.id === r.source && p.enabled),
    ) || [];
  const unique = [
    ...new Map(chats.map((r) => [r.source + "/" + r.id, r])).values(),
  ];
  if (!unique.length) return null;
  return (
    <details className="work-box project-links">
      <summary>本项目的原对话 · {unique.length}</summary>
      {unique.map((r) => (
        <button key={r.source + r.id} onClick={() => open(r.source, r)}>
          <Icon id={r.source} />
          {agentName(r.source)}
          <span>{sessionTitle(r.title) || "未命名会话"}</span>
        </button>
      ))}
    </details>
  );
}
