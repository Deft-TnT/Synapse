import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  Circle,
  Link2,
  ArrowRight,
  FileSearch,
  CornerDownRight,
} from "lucide-react";
import { summary } from "./privacy";
import { Icon, type Open } from "./agent-icon";
import { OpenExecutor, ProjectConversation } from "./ProjectConversation";
import { TaskDetails, TaskStatus, CopyValue } from "./task-details";
import { nextStep, type Receipt } from "./task-feed";
import { agentName } from "./session-desk";
import { taskResult } from "./task-result";
import { isPair, localFolder, pair, type Relay } from "./relay";
import {
  proof,
  reportReady,
  topic,
  tally,
  type Launch,
  type Target,
} from "./workbench-state";
import { fmt } from "./Spend";

type Props = {
  r: Receipt;
  rows: Receipt[];
  open: Open;
  relay: (r: Relay) => void;
  ask: (l: Launch) => void;
  choose: (id: string) => void;
};
export function DeskReport({ r, rows, open, relay, ask, choose }: Props) {
  const [feedback, tell] = useState(""),
    [busy, wait] = useState(false);
  const t = r.task,
    local = r.from.client === "synapse",
    path = r.project || "";
  const peer =
    t?.local_batch && t.local_count === 2
      ? rows.find((o) => o.id !== r.id && o.task?.local_batch === t.local_batch)
      : undefined;
  const usage = tally([r]),
    result = taskResult(t?.report, t?.audit);
  const canContinue =
    r.state === "COMPLETED" &&
    localFolder(path) &&
    !!r.to.sessionId &&
    !rows.some(
      (other) =>
        other.task?.continued_from_task_id === r.id &&
        (other.state !== "FAILED" || !!other.to.sessionId),
    );
  const lookup = async () => {
    wait(true);
    try {
      const response = await invoke<{ found: boolean; report?: unknown }>(
        "workbench_action",
        {
          action: "receipt",
          input: {
            task_id: r.id,
            project: r.project,
            session_id: r.to.sessionId,
            client: r.to.client,
            round: r.pass - 1,
          },
        },
      );
      const work = taskResult(response.report, null).work;
      tell(
        response.found
          ? "已在本机找回，未重发。" +
              (local ? "" : "不代表发起方已经读到。") +
              "\n" +
              work
          : "尚无可核实的报告，请在原对话查看。未重新派发。",
      );
    } catch (e) {
      tell(summary(String(e)));
    } finally {
      wait(false);
    }
  };
  const model =
    t?.evidence?.model || t?.receipt?.accepted_model || t?.model_request?.model;
  const pending = nextStep(r.state);
  return (
    <article className="work-box work-detail">
      <div className="work-line">
        <span className="fine">
          {new Date(r.at).toLocaleString("zh-CN", { hour12: false })} · 第{" "}
          {r.pass} 轮
        </span>
        <TaskStatus state={r.state} />
      </div>
      <h2>{topic(r)}</h2>
      <div className="work-route">
        {local ? (
          <span>本机工作台</span>
        ) : (
          <button
            disabled={!r.from.sessionId}
            onClick={() => open(r.from.client, r.from.sessionId)}
          >
            <Icon id={r.from.client} />
            {agentName(r.from.client)} · 发起对话
          </button>
        )}
        <ArrowRight size={14} />
        <OpenExecutor
          r={r}
          label={agentName(r.to.client) + " · 执行对话"}
          open={open}
        />
      </div>
      <p className="fine">
        {model
          ? summary(model) +
            " · " +
            (t?.model_status === "VERIFIED"
              ? "已核实"
              : t?.model_status === "MISMATCH"
                ? "模型不符"
                : "待核实")
          : "执行模型暂不可用"}
        {t?.evidence?.effort ? " · " + t.evidence.effort : ""}
        {usage.known > 0 && " · 已记录 " + fmt(usage.total) + " 词元"}
      </p>
      {t ? (
        <>
          <ProjectConversation r={r} />
          <ol className="proof">
            {proof(r).map((item) => (
              <li data-ok={item.ok} key={item.label}>
                {item.ok ? <Check size={13} /> : <Circle size={10} />}
                {item.label}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="fine">早期回执没有完整核对记录，可打开原对话查看。</p>
      )}
      {(r.reason || pending) && (
        <div className="work-caution">
          {pending && <p>{pending}</p>}
          {r.reason && <p>{summary(r.reason)}</p>}
        </div>
      )}
      {peer && (
        <section className="compare">
          <div className="work-line">
            <h3>双端独立答复</h3>
            <button onClick={() => choose(peer.id)}>
              <Link2 size={13} />
              查看另一端
            </button>
          </div>
          {[r, peer].map((item) => (
            <div key={item.id}>
              <b>
                <Icon id={item.to.client} />
                {agentName(item.to.client)}
              </b>
              <p>
                {taskResult(item.task?.report, null).work ||
                  "该端尚未返回可用结果"}
              </p>
            </div>
          ))}
        </section>
      )}
      {t && (
        <div className="work-actions">
          {r.to.sessionId && (
            <button onClick={lookup} disabled={busy}>
              <FileSearch size={14} />
              {busy ? "核对中…" : "回查已有结果"}
            </button>
          )}
          {reportReady(r) && result.work && (
            <CopyValue label="复制结论" value={result.work} />
          )}
          {canContinue && local && (
            <button
              onClick={() =>
                ask({ path, previous: r, target: r.to.client as Target })
              }
            >
              <CornerDownRight size={14} />
              续问原对话
            </button>
          )}
          {canContinue &&
            !local &&
            isPair(r.from.client) &&
            pair(r.from.client) === r.to.client && (
              <button
                onClick={() =>
                  relay({
                    path,
                    source: r.from.client as Relay["source"],
                    session: r.from.sessionId,
                    previous: r.id,
                    visible: t.route === "visible",
                  })
                }
              >
                接着上轮
              </button>
            )}
        </div>
      )}
      {feedback && (
        <p className="work-found" role="status">
          {feedback}
        </p>
      )}
      {t?.answer_truncated && (
        <p className="fine">长答复已截短，完整内容请看原对话。</p>
      )}
      {t && <TaskDetails task={t} id={r.id} state={r.state} />}
    </article>
  );
}
