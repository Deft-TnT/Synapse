import { connectionBinding } from "./caller-binding.ts";
import { redactError } from "./task-bridge.ts";
import { watchQueue, confirmStopped } from "./queue.ts";
import { interruptOwned } from "./active-turns.ts";
import { review } from "./review.ts";
import type { McpServer } from "@modelcontextprotocol/server";
import { caller, launchedBy } from "./host-tools.ts";
import { engine } from "./reply.ts";
import { bare, canonical, waitSegment } from "./binding.ts";
import { conversation, checkEvidence, type Data } from "./native-clients.ts";
import {
  control,
  host,
  installed as configuredCaller,
  shrink,
  evidence,
} from "./task-bridge.ts";
import { schemas, agentIds } from "./task-schemas.ts";
import { delegate } from "./delegate.ts";
import { discover } from "./discovery.ts";
export function registerCollaboration(server: McpServer) {
  const installed = configuredCaller;
  if (!installed || !agentIds.includes(installed as (typeof agentIds)[number]))
    return;
  const resume = (v: Data) => {
    for (const t of v.queued ?? []) watchQueue(t.id, t.actor);
    return true;
  };
  let ready: Promise<boolean> = Promise.resolve(false);
  server.server.oninitialized = () => {
    ready = control("connected").then(resume, () => false);
  };
  const binding = connectionBinding(server, installed);
  const descriptions: Record<string, string> = {
    delegate_task:
      "Dispatch an explicitly requested cross-client handoff. Reuse message_id on retry. Return may require await_task_result.",
    submit_result:
      "Submit the executor report. Synapse captures the actual workspace delta.",
    submit_review:
      "Record independent read-only checks in the original review session.",
    request_revision: "Send authorized repairs to the bound executor.",
    await_task_result: "Wait for one bounded segment. Continue on RUNNING.",
    get_task_status: "Read this session's durable collaboration record.",
    report_blocker: "Record an execution blocker.",
  };
  for (const [name, schema] of Object.entries(schemas)) {
    server.registerTool(
      name,
      {
        description: descriptions[name] ?? name.replaceAll("_", " "),
        inputSchema: schema.strict(),
      },
      async (input, context) => {
        try {
          if (!(await ready)) {
            ready = control("connected").then(resume, () => false);
            if (!(await ready))
              throw Error("Synapse client registration is invalid");
          }
          const p = input as Data;
          const meta = caller(context.mcpReq._meta as Data | undefined);
          const credentials = {
            agent: installed,
            token: process.env.SYNAPSE_CREDENTIAL,
          };
          const snapshot = await engine.request<Data>("synapse_context", {
            ...credentials,
            call: { parent: launchedBy, caller: meta, name, arguments: p },
          });
          const enabled = (a: string) =>
            snapshot.providers?.some((v: Data) => v.id === a && v.enabled);
          if (!enabled(installed))
            throw Error("Caller disabled in Synapse settings");
          if (p.target && !enabled(p.target))
            throw Error("Target disabled in Synapse settings");
          const answer = async (): Promise<Data> => {
            const discovery = await discover(name, p, snapshot);
            if (discovery) return discovery;
            const bound = await binding.resolve(name, p, snapshot, meta);
            if (bound.problem) return bound.problem;
            const actor = bound.actor;
            if (name === "list_sessions" || name === "open_agent_session") {
              const rows = snapshot.sessions.filter((v: Data) => {
                try {
                  return (
                    enabled(v.source) &&
                    !v.parentId &&
                    canonical(v.cwd ?? v.project) === actor.project
                  );
                } catch {
                  return false;
                }
              });
              if (
                name === "list_sessions" &&
                installed === "antigravity" &&
                process.env.ANTIGRAVITY_PROJECT_ID &&
                process.env.ANTIGRAVITY_LS_ADDRESS
              ) {
                const native = await conversation("ListConversations", {
                  projectId: process.env.ANTIGRAVITY_PROJECT_ID,
                  pageSize: 100,
                });
                return {
                  sessions: rows.map((v: Data) => ({
                    client: v.source,
                    id: v.id,
                    title: v.title,
                  })),
                  native_sessions: native.conversations,
                  nextPageToken: native.nextPageToken,
                };
              }
              if (name === "list_sessions")
                return {
                  sessions: rows.map((v: Data) => ({
                    id: v.id,
                    client: v.source,
                    title: v.title,
                    project: actor.project,
                    updatedAt: v.updatedAt,
                  })),
                };
              const row = rows.find(
                (v: Data) =>
                  v.source === p.target &&
                  bare(v.source, v.id) === bare(p.target, p.session_id),
              );
              if (!row) throw Error("Session is outside the bound project");
              return engine.request<Data>("synapse_open_session", {
                ...credentials,
                target: p.target,
                id: row.id,
              });
            }
            const ctl = (a: string, data: Data) => control(a, actor, data);
            const get = async (task_id: string) =>
              shrink((await ctl("status", { task_id })).task);
            const read = async (task_id: string) => {
              const t = await get(task_id);
              if (
                t.state === "QUEUED" &&
                (t.origin.sessionId === actor.sessionId ||
                  t.reviewer.sessionId === actor.sessionId)
              )
                watchQueue(task_id, actor);
              if (
                t.final_state &&
                t.state === "DELIVERY_UNCERTAIN" &&
                t.origin.client === actor.client &&
                t.origin.sessionId === actor.sessionId
              )
                return (await ctl("ack_final", { task_id })).task;
              if (
                t.reviewer.client === actor.client &&
                t.reviewer.sessionId === actor.sessionId &&
                t.report &&
                !t.final_state &&
                ["RESULT_RECEIVED", "DELIVERY_UNCERTAIN"].includes(t.state)
              )
                return (await ctl("review_begin", { task_id })).task;
              return t;
            };
            const waitFor = async (task_id: string) => {
              const t = await read(task_id);
              const separate =
                t.reviewer.sessionId !== t.origin.sessionId ||
                t.reviewer.client !== t.origin.client;
              if (
                separate &&
                t.origin.sessionId === actor.sessionId &&
                ["RESULT_RECEIVED", "REVIEWING"].includes(t.state)
              )
                t.waiting_for_reviewer = true;
              return t;
            };
            const fault = (task_id: string, state: string, error: string) =>
              ctl("fault", { task_id, state, error });
            const send = async (target: Data, text: string) => {
              const v = await host(
                "send_message",
                { to: target.sessionId, targetClient: target.client, text },
                actor,
                true,
              );
              if (v.delivered !== true || v.reason)
                throw Error(v.reason || "Native delivery uncertain");
            };
            if (name === "delegate_task") {
              const result = (await delegate(
                p,
                actor,
                enabled,
                waitFor,
              )) as Data;
              return binding.continuation(result, actor, bound.nativeId);
            }
            if (name === "await_task_result")
              return waitSegment(
                p.task_id,
                () => waitFor(p.task_id),
                p.wait_ms,
              );
            if (name === "get_task_status") {
              const t = await read(p.task_id);
              const stop = await confirmStopped(t, actor, snapshot, ctl);
              if (stop) return stop;
              if (
                t.receipt?.route === "ConversationService" &&
                process.env.ANTIGRAVITY_PROJECT_ID
              ) {
                const native = await conversation("GetConversation", {
                  conversationId: t.executor.sessionId,
                }).catch(() => null);
                if (
                  native?.conversation?.metadata?.projectId ===
                  process.env.ANTIGRAVITY_PROJECT_ID
                )
                  t.native_state = native.conversation.state;
              }
              return { task: t };
            }
            if (name === "cancel_task") {
              const cancelled = await ctl("cancel", p);
              const native = cancelled.duplicate
                ? "Already cancelled"
                : await interruptOwned(
                    cancelled.task.executor.client,
                    cancelled.task.executor.sessionId,
                  );
              return { ...cancelled, native };
            }
            if (name === "report_blocker") return ctl("fault", p);
            if (name === "request_revision" || name === "submit_review")
              return review(name, p, actor, read, ctl, send);
            const t = await get(p.task_id);
            const row = snapshot.sessions.find(
              (s: Data) =>
                s.source === actor.client &&
                bare(actor.client, s.id) === actor.sessionId,
            );
            const actual = await evidence(t, row);
            const v = await ctl("result", {
              ...p,
              evidence: actual,
              model_status: checkEvidence(
                t.model_request,
                actual,
                t.executor.client === "claude"
                  ? t.receipt?.accepted_model
                  : undefined,
              ),
            });
            if (
              (t.wait_mode === "async" ||
                t.reviewer.client !== t.origin.client ||
                t.reviewer.sessionId !== t.origin.sessionId) &&
              !v.duplicate
            ) {
              try {
                await send(
                  t.review === false ? t.origin : t.reviewer,
                  "Synapse execution report " +
                    t.task_id +
                    ". Read get_task_status. Audit the scoped_diff and evidence read-only before submit_review.",
                );
                await ctl("wake_sent", { task_id: t.task_id });
              } catch (e) {
                return fault(t.task_id, "DELIVERY_UNCERTAIN", String(e));
              }
            }
            return v;
          };
          const data = await answer();
          return {
            content: [{ type: "text" as const, text: JSON.stringify(data) }],
            structuredContent: data,
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: redactError(e) }],
          };
        }
      },
    );
  }
}
