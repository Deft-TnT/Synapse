import { createInterface } from "node:readline";
import { canonical, requestedModel } from "./binding.ts";
import {
  cliStart,
  codexStart,
  codexEvidence,
  checkEvidence,
  type Data,
} from "./native-clients.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import type { ProjectGate } from "./project-gate.ts";

type Emit = (event: Data) => Promise<void>;

// Private stdin/stdout of an owned child. No MCP caller, network listener,
// credentials, transcript transfer or implicit second model request.
export async function directQuestion(
  job: Data,
  send: Emit,
  native = { cliStart, codexStart, codexEvidence },
) {
  const {
    project,
    task_id,
    title,
    dispatch_prompt,
    executor,
    model_request,
    resume_session_id,
  } = job;
  const target = executor?.client;
  if (
    !["codex", "antigravity"].includes(target) ||
    job.origin?.client !== "synapse" ||
    job.access !== "read" ||
    job.review !== false ||
    job.state !== "DISPATCHED" ||
    !task_id ||
    !dispatch_prompt ||
    !project ||
    canonical(project) !== project ||
    executor.project !== project
  )
    throw new DeliveryRefused("项目或任务身份未通过核对，本轮未发送。");
  const choice = requestedModel(model_request, {});
  if (!choice.model || !["none", "minimal", "low"].includes(choice.effort))
    throw new DeliveryRefused("直问仅接受已选定的低强度模型。");
  let finish!: (v: Data) => void;
  const final = new Promise<Data>((resolve) => {
    finish = resolve;
  });
  let release!: (ready: boolean) => void;
  const released = new Promise<boolean>((resolve) => {
    release = resolve;
  });
  const gate: ProjectGate = {
    previousId: job.resume_project_id ?? undefined,
    direct: (answer) => finish({ answer }),
    codexReleased: release,
    check: async () => {
      if (canonical(project) !== project)
        throw new DeliveryRefused("项目已变化，未发送。");
    },
  };
  const end = (state: string) => finish({ state });
  const resume = resume_session_id ?? undefined;
  const receipt =
    target === "codex"
      ? await native.codexStart(
          project,
          dispatch_prompt,
          choice,
          resume,
          end,
          "read-only",
          title,
          gate,
        )
      : await native.cliStart(
          target,
          project,
          dispatch_prompt,
          choice,
          resume,
          end,
          gate,
        );
  if (!receipt.session_id || (resume && receipt.session_id !== resume))
    throw Error("Unconfirmed native session");
  await send({ event: "accepted", receipt });
  const { answer, state } = await final;
  if (target === "codex") await released;
  if (
    !answer?.work?.trim() ||
    answer.session_id !== receipt.session_id ||
    (target === "codex" &&
      (!receipt.turn_id || answer.turn_id !== receipt.turn_id))
  ) {
    await send({ event: "stopped", state: state || "PAUSED" });
    return;
  }
  const evidence: Data =
    target === "codex"
      ? await native.codexEvidence(receipt, project).catch(() => ({}))
      : {
          model: receipt.accepted_model,
          effort: /-(none|low)$/.exec(receipt.accepted_model || "")?.[1],
          session_id: receipt.session_id,
          source: "agy init + matching final result",
        };
  if (answer.usage) evidence.usage = answer.usage;
  await send({
    event: "result",
    session_id: receipt.session_id,
    turn_id: receipt.turn_id,
    work: answer.work.slice(0, 65536),
    truncated: answer.work.length > 65536,
    evidence,
    model_status: checkEvidence(choice, evidence),
  });
}
export async function workbenchPipe() {
  const send: Emit = (event) =>
    new Promise((resolve, reject) =>
      process.stdout.write(JSON.stringify(event) + "\n", (e) =>
        e ? reject(e) : resolve(),
      ),
    );
  const timeout = setTimeout(() => process.exit(3), 12 * 60_000);
  try {
    for await (const line of createInterface({ input: process.stdin })) {
      if (line.length > 100000) throw new DeliveryRefused("问题太长。");
      await directQuestion(JSON.parse(line), send);
      return;
    }
  } catch (e) {
    await send(
      e instanceof DeliveryRefused
        ? {
            event: "stopped",
            state: "FAILED",
            refused: true,
            reason: e.message.slice(0, 280),
          }
        : { event: "stopped", state: "DELIVERY_UNCERTAIN" },
    );
  } finally {
    clearTimeout(timeout);
  }
}
