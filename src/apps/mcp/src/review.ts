import { gateFor } from "./project-gate.ts";
import { codexStart, cliStart, type Data } from "./native-clients.ts";
import { deliveryFault } from "./delivery-errors.ts";
export async function review(
  name: string,
  p: Data,
  actor: Data,
  read: (id: string) => Promise<Data>,
  ctl: (action: string, p: Data) => Promise<Data>,
  send: (target: Data, text: string) => Promise<void>,
) {
  let revisionParams = p;
  if (name === "submit_review") {
    await read(p.task_id);
    const reviewed = await ctl("review", p);
    if (
      reviewed.task.state !== "REVISION_REQUIRED" ||
      reviewed.task.round >= reviewed.task.repair_limit
    ) {
      if (
        !reviewed.duplicate &&
        reviewed.task.wait_mode === "async" &&
        (reviewed.task.origin.client !== actor.client ||
          reviewed.task.origin.sessionId !== actor.sessionId)
      ) {
        try {
          await send(
            reviewed.task.origin,
            "Synapse audit " +
              p.task_id +
              " " +
              (reviewed.task.final_state ?? reviewed.task.state) +
              ". Read get_task_status for the report.",
          );
        } catch (e) {
          return ctl("final_delivery_uncertain", {
            task_id: p.task_id,
            error: String(e),
          });
        }
      }
      return reviewed;
    }
    revisionParams = {
      task_id: p.task_id,
      message_id: "repair:" + p.message_id,
      instructions: JSON.stringify(p.audit.findings),
    };
  }

  {
    const v = await ctl("revision", revisionParams);
    if (!v.duplicate) {
      if (v.task.state === "QUEUED")
        (await import("./queue.ts")).watchQueue(v.task.task_id, actor);
      else await sendRevision(v.task, ctl, send);
    }
    return v;
  }
}
export async function sendRevision(
  t: Data,
  ctl: (action: string, p: Data) => Promise<Data>,
  send: (target: Data, text: string) => Promise<void>,
) {
  try {
    const text = t.dispatch_prompt;
    if (
      ["codex", "claude"].includes(t.executor.client) ||
      (t.executor.client === "antigravity" && t.receipt?.route === "cli")
    ) {
      const notify = (state: string, error: string) => {
        void ctl("native_end", { task_id: t.task_id, state, error }).catch(
          () => {},
        );
      };
      const selected = {
        model: t.model_request?.model ?? t.evidence?.model,
        effort: t.model_request?.effort ?? t.evidence?.effort,
      };
      const receipt =
        t.executor.client === "codex"
          ? await codexStart(
              t.project,
              text,
              selected,
              t.executor.sessionId,
              notify,
              undefined,
              undefined,
              gateFor(t, ctl),
            )
          : await cliStart(
              t.executor.client,
              t.project,
              text,
              selected,
              t.executor.sessionId,
              notify,
              gateFor(t, ctl),
            );
      await ctl("rebound", { task_id: t.task_id, receipt });
    } else await send(t.executor, text);
  } catch (e) {
    return ctl("fault", {
      task_id: t.task_id,
      ...deliveryFault(e),
    });
  }
}
