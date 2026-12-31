import type { Data } from "./native-clients.ts";

const reportLists = [
  "files",
  "tests",
  "issues",
  "deviations",
  "risks",
] as const;

function question(task: Data) {
  return task.access === "read" && task.review === false && task.round === 0;
}

// A native wake may finish after the recipient has already retrieved the
// result. Persist only the transport receipt, never replay a submission.
export async function wakeResult(
  result: Data,
  send: (target: Data, text: string) => Promise<void>,
  ctl: (action: string, params: Data) => Promise<Data>,
) {
  const t = result.task;
  if (result.duplicate || t.wake_status !== "PENDING") return result;
  const destination = t.review === false ? t.origin : t.reviewer;
  const hint =
    t.after_wake === "RESULT_RECEIVED" && t.review !== false
      ? "仅在 REVIEWING 时只读审计 scoped_diff 和证据，再 submit_review。"
      : "核对状态并向发起人报告。";
  let queued = true;
  try {
    await send(
      destination,
      `Synapse 结果可查。get_task_status({"task_id":"${t.task_id}"})。${hint}`,
    );
  } catch {
    queued = false;
  }
  return ctl("wake_sent", { task_id: t.task_id, round: t.round, queued });
}

// Only the authenticated, persisted task controls whether a short submission
// is allowed. Never infer permission from the incoming report or caller.
export function submission(task: Data, params: Data) {
  if (task.task_id !== params.task_id) throw Error("提交的任务编号不匹配");
  if (!question(task)) {
    if (
      !params.message_id ||
      reportLists.some((key) => !Array.isArray(params.report[key]))
    )
      throw Error(
        "开发或审计任务须提供 message_id 和完整的 report，包含 work、files、tests、issues、deviations、risks。",
      );
    return params;
  }
  const report = { ...params.report };
  for (const key of reportLists) report[key] ??= [];
  return {
    ...params,
    // Same key as the full return contract. The Rust store fingerprints
    // the normalized report and rejects changed payloads on retry.
    message_id: params.message_id ?? `result-${task.task_id}-${task.round}`,
    report,
  };
}

// Project only at the MCP boundary. The scheduler, audit UI, native
// receipts and get_task_status continue to use the complete task.
export function taskReply(name: string, data: Data, brief = false): Data {
  const task = data.task;
  if (!task || typeof task !== "object" || !task.task_id) return data;
  const { task_id, state, model_status, error } = task;
  if (name === "submit_result") {
    return {
      duplicate: data.duplicate === true,
      task: {
        task_id,
        state,
        model_status,
        ...(error ? { error } : {}),
        ...(task.wake_status ? { wake_status: task.wake_status } : {}),
      },
    };
  }
  if (name === "get_task_status" && brief) {
    const { project, access, review, acceptance, requirement, round } = task;
    return {
      ...data,
      task: {
        task_id,
        state,
        project,
        access,
        review,
        round,
        model_status,
        task: task.task,
        ...(task.state === "REVISING" ? { revision: task.revision } : {}),
        requirement,
        acceptance,
        executor: {
          client: task.executor?.client,
          sessionId: task.executor?.sessionId,
        },
        ...(error ? { error } : {}),
      },
    };
  }
  if (
    (name !== "delegate_task" && name !== "await_task_result") ||
    !question(task) ||
    state !== "COMPLETED" ||
    error ||
    !task.report?.work ||
    !Array.isArray(task.scoped_diff?.files) ||
    task.scoped_diff.files.length ||
    task.scoped_diff.patch
  )
    return data;

  // Preserve every finding and test. Only remove known empty fields and
  // redundant native receipts from a successful no-change answer.
  const report = { ...task.report };
  for (const field of reportLists)
    if (Array.isArray(report[field]) && !report[field].length)
      delete report[field];
  const { client, sessionId } = task.executor;
  return {
    ...data,
    task: {
      task_id,
      state,
      model_status,
      report,
      ...(task.evidence?.model
        ? {
            evidence: {
              model: task.evidence.model,
              effort: task.evidence.effort,
            },
          }
        : {}),
      executor: { client, sessionId },
      ...(task.receipt?.route
        ? { receipt: { route: task.receipt.route } }
        : {}),
      scoped_diff: { files: [] },
    },
  };
}
