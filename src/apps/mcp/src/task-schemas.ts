import { maxWaitMs } from "./task-wait.ts";
import * as z from "zod/v4";
import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { Data } from "./native-clients.ts";
export const agentIds = ["antigravity", "codex", "deepseek", "claude"] as const;
const agent = z.enum(agentIds),
  str = z.string().trim().min(1),
  taskId = z.uuid();
const confirmation = { confirmed_session: str.optional() };
const projectPath = { project_path: str.max(32767).optional() };
const workspace = {
  ...projectPath,
  caller_session_id: str.max(256).optional(),
};
const id = {
    task_id: taskId,
    binding_token: z.uuid().optional(),
    ...projectPath,
    ...confirmation,
  },
  mutation = { ...id, message_id: str.max(128) };
const report = z.object({
  work: str,
  files: z.array(str),
  tests: z.array(
    z.object({
      command: str,
      outcome: z.enum(["passed", "failed", "skipped"]),
      details: z.string(),
    }),
  ),
  issues: z.array(str),
  deviations: z.array(str),
  risks: z.array(str),
});
export const schemas = {
  list_agents: z.object({}),
  list_sessions: z.object({ ...workspace, ...confirmation }),
  open_agent_session: z.object({
    ...confirmation,
    target: agent,
    session_id: str,
  }),
  get_agent_quota: z.object({ target: agent }),
  get_available_models: z.object({ target: agent }),
  get_default_model: z.object({ target: agent }),
  accept_task: z.object({ task_id: taskId, project_path: str.max(32767) }),
  delegate_task: z.object({
    delivery: z.enum(["auto", "visible"]).optional(),
    ...workspace,
    ...confirmation,
    message_id: str.max(128).optional(),
    target: agent,
    reviewer: z.union([agent, z.literal("sender")]).default("sender"),
    reviewer_session_id: str.optional(),
    access: z.enum(["read", "write"]).default("write"),
    task: str,
    requirement: str.optional(),
    title: str.optional(),
    acceptance: z.array(str).min(1).optional(),
    continue_task_id: taskId.optional(),
    parent_task_id: taskId.optional(),
    model: str.optional(),
    effort: str.optional(),
    wait_mode: z.enum(["auto", "await", "async"]).default("auto"),
    review: z.boolean().default(true),
    repair_rounds: z.number().int().min(0).max(3).default(0),
  }),
  await_task_result: z.object({
    ...id,
    wait_ms: z.number().int().min(0).max(maxWaitMs).optional(),
  }),
  get_task_status: z.object({ ...id, brief: z.boolean().optional() }),
  submit_result: z.object({
    ...mutation,
    message_id: mutation.message_id.optional(),
    report: report
      .partial({
        files: true,
        tests: true,
        issues: true,
        deviations: true,
        risks: true,
      })
      .strict(),
  }),
  submit_review: z.object({
    ...mutation,
    audit: z.object({
      passed: z.boolean(),
      checks: z.array(str).min(1),
      findings: z.array(str),
    }),
  }),
  request_revision: z.object({ ...mutation, instructions: str }),
  cancel_task: z.object(mutation),
  report_blocker: z.object({
    ...mutation,
    state: z.enum([
      "FAILED",
      "PAUSED",
      "QUOTA_EXHAUSTED",
      "CLIENT_OFFLINE",
      "WAITING_APPROVAL",
    ]),
    error: str,
  }),
};

// Hooks identify the native caller from the arguments sent over the wire.
export function collaborationInput(
  schema: z.ZodObject,
): StandardSchemaWithJSON<{ parsed: Data; raw: unknown }> {
  const checked = schema.strict();
  return {
    "~standard": {
      version: 1,
      vendor: "synapse",
      validate(raw) {
        const result = checked.safeParse(raw ?? {});
        return result.success
          ? { value: { parsed: result.data, raw: raw ?? {} } }
          : { issues: result.error.issues };
      },
      jsonSchema: {
        input: () => {
          // Tool schemas are embedded documents. Omit the repeated dialect URI.
          const input = z.toJSONSchema(checked, { io: "input" });
          delete input.$schema;
          return input;
        },
        output: () => z.toJSONSchema(checked),
      },
    },
  };
}
