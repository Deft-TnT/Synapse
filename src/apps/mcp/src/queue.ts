import { gateFor } from "./project-gate.ts";
import { bare, sessionProject } from "./binding.ts";
import { deliveryFault } from "./delivery-errors.ts";
import { dispatch as dispatchTask } from "./dispatch.ts";
import { control, host } from "./task-bridge.ts";
import { engine } from "./reply.ts";
import { launchedBy } from "./host-tools.ts";
import { sendRevision } from "./review.ts";
import type { Data } from "./native-clients.ts";

export async function deliver(t: Data, actor: Data) {
  if (t.route === "visible") return;
  const id = t.task_id,
    text = t.dispatch_prompt;
  if (!text) throw Error("Missing backend return contract");
  const ctl = (action: string, params: Data) => control(action, actor, params);
  const fault = (task_id: string, state: string, error: string) =>
    ctl("fault", {
      task_id,
      state,
      error,
      ...(state === "FAILED" ? { refused: true } : {}),
    });
  if (t.state === "REVISING")
    return sendRevision(t, ctl, async (target, text) => {
      const v = await host(
        "send_message",
        { to: target.sessionId, targetClient: target.client, text },
        actor,
        true,
      );
      if (v.delivered !== true || v.reason)
        throw Error(v.reason || "Native delivery uncertain");
    });
  let accepted = false;
  let pending: { state: string; msg: string } | undefined;
  const notify = (state: string, msg: string) => {
    if (!accepted) {
      pending = { state, msg };
      return;
    }
    void ctl("native_end", { task_id: id, state, error: msg }).catch(() => {});
  };
  try {
    const gate = gateFor(t, ctl);
    const released =
      t.executor.client === "codex"
        ? new Promise<boolean>((resolve) => {
            gate.codexReleased = resolve;
          })
        : Promise.resolve(true);
    const receipt = await dispatchTask(
      t.executor.client,
      actor.project,
      text,
      t.title,
      id,
      t.model_request,
      t.route,
      (name, args) =>
        engine.request<Data>(
          name,
          {
            ...args,
            actor,
            agent: actor.client,
            token: process.env.SYNAPSE_CREDENTIAL,
          },
          70_000,
        ),
      notify,
      undefined,
      t.access === "read",
      t.resume_session_id ?? undefined,
      gate,
    );
    const sessionId = bare(t.executor.client, receipt.session_id);
    const committed = await ctl("accepted", {
      task_id: id,
      session_id: sessionId,
      receipt,
    });
    accepted = true;
    if (committed.auto_open_session === true && !committed.duplicate)
      void released
        .then((ready) => {
          if (!ready) return;
          return engine.request("synapse_open_session", {
            agent: actor.client,
            token: process.env.SYNAPSE_CREDENTIAL,
            actor,
            target: t.executor.client,
            id: sessionId,
            task_id: id,
          });
        })
        .catch(() => {});
    if (pending) notify(pending.state, pending.msg);
  } catch (e) {
    const { state, error } = deliveryFault(e);
    await fault(id, state, error).catch(() => {});
  }
}
const watching = new Map<string, ReturnType<typeof setTimeout>>();
export function watchQueue(id: string, actor: Data) {
  if (watching.has(id)) return;
  let missingSince = 0;
  const schedule = () => {
    const timer = setTimeout(() => void pump(), 1500);
    timer.unref();
    watching.set(id, timer);
  };
  async function pump() {
    try {
      const snap = await engine.request<Data>("synapse_context", {
        agent: actor.client,
        token: process.env.SYNAPSE_CREDENTIAL,
        call: {
          parent: launchedBy,
          caller: null,
          name: "get_task_status",
          arguments: {},
        },
      });
      const pinned =
        snap.named?.sessionId ??
        (actor.client === "codex" ? process.env.CODEX_THREAD_ID : undefined);
      if (pinned && bare(actor.client, pinned) !== actor.sessionId) {
        watching.delete(id);
        return;
      }
      const session = (snap.sessions ?? []).find((v: Data) => {
        try {
          return (
            v.source === actor.client &&
            bare(actor.client, v.id) === actor.sessionId &&
            sessionProject(v) === actor.project
          );
        } catch {
          return false;
        }
      });
      if (!session && actor.binding !== "await-connection") {
        if (!missingSince) missingSince = Date.now();
        if (Date.now() - missingSince < 60000) {
          schedule();
          return;
        }
        await control("queue_offline", actor, { task_id: id });
        watching.delete(id);
        return;
      }
      missingSince = 0;
      const t = (await control("status", actor, { task_id: id })).task;
      if (t.state !== "QUEUED") {
        watching.delete(id);
        return;
      }
      if (
        ![actor.client, t.executor.client].every((client) =>
          snap.providers.some((v: Data) => v.id === client && v.enabled),
        )
      ) {
        await control("fault", actor, {
          task_id: id,
          state: "CLIENT_OFFLINE",
          error: "Client disabled while queued",
        });
        watching.delete(id);
        return;
      }
      const v = await control("claim", actor, { task_id: id });
      if (v.claimed) {
        watching.delete(id);
        await deliver(v.task, actor);
        return;
      }
    } catch {
      /* No delivery until the durable reservation is confirmed. */
    }
    schedule();
  }
  schedule();
}
export function stopQueues() {
  for (const timer of watching.values()) clearTimeout(timer);
  watching.clear();
}
export async function confirmStopped(
  t: Data,
  actor: Data,
  snapshot: Data,
  ctl: (action: string, p: Data) => Promise<Data>,
) {
  if (
    t.state === "CANCELLED" &&
    t.write_reserved &&
    t.origin.client === actor.client &&
    t.origin.sessionId === actor.sessionId
  ) {
    const ended = snapshot.sessions.some(
      (v: Data) =>
        v.source === t.executor.client &&
        bare(v.source, v.id) === t.executor.sessionId &&
        v.state === "idle" &&
        Date.parse(v.updatedAt) >= t.finished_at,
    );
    if (ended)
      return ctl("confirmed_stop", {
        task_id: t.task_id,
        session_id: t.executor.sessionId,
      });
  }

  return null;
}
