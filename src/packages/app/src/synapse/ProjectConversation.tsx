import { useState, useEffect } from "react";
import { Folder, ExternalLink, Terminal } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { summary } from "./privacy";
import { CopyValue } from "./task-details";
import type { Receipt } from "./task-feed";
import type { Open } from "./Monitor";
import { localFolder } from "./relay";

export function ProjectLabel({ path }: { path?: string }) {
  if (!path) return null;
  const safe = summary(path);
  const label =
    safe
      .split(/[\\/]+/)
      .filter(Boolean)
      .pop() || safe;
  return (
    <span className="task-folder" title={safe}>
      <Folder size={13} /> <span>{label}</span>
    </span>
  );
}

const agyCLI = (r: Receipt) =>
  r.to.client === "antigravity" && r.task?.receipt?.route === "cli";
const codex = (r: Receipt) =>
  r.to.client === "codex" && r.task?.receipt?.route === "app-server";

export function OpenExecutor({
  r,
  label,
  open,
}: {
  r: Receipt;
  label: string;
  open: Open;
}) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const cli = agyCLI(r);
  if (!cli && !codex(r))
    return (
      <button
        disabled={!r.to.sessionId}
        onClick={() => open(r.to.client, r.to.sessionId)}
      >
        {label}
      </button>
    );
  const unavailable =
    cli &&
    (r.task?.write_reserved ||
      ![
        "COMPLETED",
        "RESULT_RECEIVED",
        "REVIEWING",
        "REVISION_REQUIRED",
        "FAILED",
        "PAUSED",
      ].includes(r.state));
  return (
    <>
      <button
        title={
          unavailable
            ? "此轮结束后可打开原对话"
            : cli
              ? "在独立终端打开原对话，不发送新消息"
              : "在 Codex 打开原对话"
        }
        disabled={pending || !r.to.sessionId || unavailable}
        onClick={async () => {
          setPending(true);
          setFeedback("");
          try {
            await invoke("collaboration_open_original", { taskId: r.id });
            setFeedback(
              cli ? "已请求在终端打开原对话" : "已请求打开 Codex 原对话",
            );
          } catch (e) {
            setFeedback(summary(String(e)));
          } finally {
            setPending(false);
          }
        }}
      >
        {cli ? <Terminal size={14} /> : <ExternalLink size={14} />}
        {cli ? "反重力" : "Codex"} ·{" "}
        {unavailable ? "执行中" : pending ? "打开中" : "打开原对话"}
      </button>
      {feedback && <small role="status">{feedback}</small>}
    </>
  );
}

function PendingReceiver({ r }: { r: Receipt }) {
  const end = r.task?.receiver_until ?? 0;
  const [expired, setExpired] = useState(() => Date.now() >= end);
  useEffect(() => {
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, end - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [end]);
  if (expired) return <p>领取已过期，未启动其他对话。</p>;
  const args = JSON.stringify({ task_id: r.id, project_path: r.project });
  return (
    <div className="task-receiver">
      <span>
        在 {new Date(end).toLocaleTimeString("zh-CN")} 前粘贴到同一目录的
        {r.to.client === "codex" ? " Codex " : "反重力"}对话
      </span>
      <CopyValue
        label="复制领取指令"
        value={
          "请在当前项目用 synapse 的 accept_task 领取这项只读任务。若工具未直接列出，先从内置 MCP 工具目录查找 synapse 的 accept_task 和 submit_result。仅在当前会话工作目录与参数一致时领取，不切换目录。成功后按返回的契约调用 submit_result，不转派。失败时报告工具错误摘要，不要猜测。参数为 " +
          args
        }
      />
    </div>
  );
}

export function ProjectConversation({ r }: { r: Receipt }) {
  if (!r.task || !localFolder(r.project)) return null;
  const native = r.task.receipt;
  const linked = !!native?.project_id;
  const cli = agyCLI(r);
  const hint = cli
    ? "这是 agy 命令行对话。若反重力桌面侧栏没有显示，请在本轮结束后打开原对话。"
    : codex(r)
      ? "本轮结束后点「打开原对话」，让 Codex 载入同目录项目。也可在设置中开启「派发后自动打开执行会话」。"
      : r.state === "PREPARING_PROJECT" && r.to.client === "codex"
        ? "正在核对 Codex 项目。首次打开文件夹时，请在 Codex 确认信任。"
        : "";
  return (
    <section className="task-project" aria-label="项目与原对话">
      <div>
        <Folder size={14} />
        <span>{linked ? "已核对项目" : "工作目录"}</span>
        <code title={r.project}>{r.project}</code>
        <CopyValue label="复制路径" value={r.project} />
      </div>
      {r.task.route === "visible" ? (
        r.state === "AWAITING_RECEIVER" ? (
          <PendingReceiver r={r} />
        ) : (
          native?.route === "visible" && (
            <p>已在指定对话接收 · 沿用该对话当前模型</p>
          )
        )
      ) : (
        hint && <p>{hint}</p>
      )}
      {(r.task.task || native?.session_id) && (
        <details>
          <summary>查看交接内容与会话编号</summary>
          {r.task.task && (
            <p className="task-request">{summary(r.task.task)}</p>
          )}
          {linked && (
            <div>
              执行端项目 <code>{summary(native?.project_id)}</code>
            </div>
          )}
          {native?.session_id && (
            <div>
              原对话 <code>{summary(native.session_id)}</code>
              <CopyValue
                label="复制会话 ID"
                value={summary(native.session_id)}
              />
            </div>
          )}
        </details>
      )}
    </section>
  );
}
