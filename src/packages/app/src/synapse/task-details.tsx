import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { unknown } from "./state";

const states: Record<string, [string, string, number]> = {
  PLANNING: ["规划中", "neutral", 0],
  QUEUED: ["排队中", "waiting", 0],
  DISPATCHED: ["已派发", "running", 0],
  EXECUTING: ["执行中", "running", 1],
  RUNNING: ["运行中", "running", 1],
  RESULT_RECEIVED: ["开发完成", "running", 2],
  WAITING_APPROVAL: ["等待审批", "waiting", 1],
  REVIEWING: ["审计中", "running", 3],
  REVISION_REQUIRED: ["需要修改", "waiting", 3],
  REVISING: ["修改中", "running", 1],
  COMPLETED: ["协作完成", "idle", 4],
  FAILED: ["失败", "failed", 1],
  CANCELLED: ["已取消", "neutral", 1],
  PAUSED: ["已暂停", "waiting", 1],
  QUOTA_EXHAUSTED: ["额度耗尽", "waiting", 1],
  CLIENT_OFFLINE: ["客户端离线", "failed", 0],
  DELIVERY_UNCERTAIN: ["投递待核实", "waiting", 0],
  ACCEPTED: ["已接收", "running", 1],
  REJECTED: ["已拒绝", "failed", 0],
  STARTED: ["已开始", "running", 1],
  DELIVERED: ["已投递", "running", 0],
  CONFIRMED: ["已确认", "idle", 4],
  EXPIRED: ["已过期", "neutral", 0],
  WITHDRAWN: ["已撤回", "neutral", 0],
};
const stateInfo = (state: string) =>
  states[state.toUpperCase()] ?? [unknown, "neutral", 0];
export const taskLabel = (state: string) => stateInfo(state)[0];
const modelLabels: Record<string, string> = {
  REQUESTED: "已请求",
  SUBMITTED: "已提交",
  VERIFIED: "实际模型已验证",
  UNVERIFIED: "实际模型待验证",
  MISMATCH: "实际模型与请求不一致",
};

export function TaskStatus({ state }: { state: string }) {
  const [label, tone] = stateInfo(state);
  return <span className={"task-status " + tone}>{label}</span>;
}
export function TaskStages({
  state,
  review,
  hasDiff,
}: {
  state: string;
  review?: boolean;
  hasDiff: boolean;
}) {
  const current = stateInfo(state)[2];
  return (
    <ol className="task-stages" aria-label="协作阶段">
      {["派发", "执行", "专属 Diff", "审计", "完成"].map((label, i) => {
        const skipped = review === false && i === 3;
        const reached = !skipped && i < current && (i !== 2 || hasDiff);
        return (
          <li
            key={label}
            className={skipped ? "skipped" : reached ? "done" : undefined}
            aria-current={i === current ? "step" : undefined}
          >
            {label}
            {skipped && "（跳过）"}
          </li>
        );
      })}
    </ol>
  );
}
export function CopyValue({ label, value }: { label: string; value: string }) {
  const [feedback, setFeedback] = useState("");
  return (
    <button
      onClick={() =>
        void navigator.clipboard
          .writeText(value)
          .then(() => setFeedback("已复制"))
          .catch(() => setFeedback("复制失败"))
      }
    >
      {feedback === "已复制" ? <Check size={13} /> : <Copy size={13} />}{" "}
      {feedback || label}
    </button>
  );
}

type Model = { model?: string; effort?: string };
export type TaskData = {
  model_status: string;
  model_request: Model | null;
  evidence?: Model;
  report?: unknown;
  audit?: unknown;
  review?: boolean;
  scoped_diff?: { files: unknown[]; patch?: string };
};
export function TaskDetails({
  task,
  id,
  state,
}: {
  task: TaskData;
  id: string;
  state: string;
}) {
  return (
    <>
      <TaskStages
        state={state}
        review={task.review}
        hasDiff={!!task.scoped_diff}
      />
      <div className="task-actions">
        <CopyValue label="复制 Task ID" value={id} />
        {task.report != null && (
          <CopyValue
            label="复制报告"
            value={JSON.stringify(task.report, null, 2)}
          />
        )}
      </div>
      <details>
        <summary>模型验证与审计记录</summary>
        <p>{modelLabels[task.model_status] ?? unknown}</p>
        <p>
          请求模型 {task.model_request?.model ?? "由客户端决定"} · 推理等级{" "}
          {task.model_request?.effort ?? "由客户端决定"}
        </p>
        <p>
          实际模型 {task.evidence?.model ?? unknown} · 推理等级{" "}
          {task.evidence?.effort ?? unknown}
        </p>
        {task.report != null && (
          <pre>{JSON.stringify(task.report, null, 2)}</pre>
        )}
        {task.audit != null && <pre>{JSON.stringify(task.audit, null, 2)}</pre>}
      </details>
      {task.scoped_diff && (
        <details className="task-diff">
          <summary>专属 Diff · {task.scoped_diff.files.length} 个文件</summary>
          <pre>
            {task.scoped_diff.patch ||
              (task.scoped_diff.files.length
                ? JSON.stringify(task.scoped_diff.files, null, 2)
                : "本轮无工作区改动")}
          </pre>
        </details>
      )}
    </>
  );
}
