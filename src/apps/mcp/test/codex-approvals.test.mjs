import assert from "node:assert/strict";
import test from "node:test";
import {
  approvalReply,
  isSynapseRegistration,
} from "../src/codex-approvals.ts";
import { CodexRpcError } from "../src/codex-server.ts";
import { projectFor, nameThread } from "../src/codex-projects.ts";

test("headless approval is a one-off for an exact Synapse return tool and active thread", () => {
  const request = {
    id: 1,
    method: "mcpServer/elicitation/request",
    params: {
      threadId: "a",
      turnId: "t",
      serverName: "synapse",
      mode: "form",
      _meta: {
        codex_approval_kind: "mcp_tool_call",
        tool_name: "submit_result",
      },
      requestedSchema: { type: "object", properties: {} },
    },
  };
  const allowed = (p) => p.threadId === "a" && p.turnId === "t";
  for (const name of [
    "submit_result",
    "report_blocker",
    "get_task_status",
    "list_agents",
    "list_sessions",
  ]) {
    const params = {
      ...request.params,
      _meta: { ...request.params._meta, tool_name: name },
    };
    assert.deepEqual(
      approvalReply({ ...request, params }, allowed).response.result,
      { action: "accept", content: {}, _meta: null },
    );
  }
  for (const fields of [
    { serverName: "other" },
    { serverName: "synapse2" },
    { mode: "url" },
    { threadId: "b" },
    { turnId: "s" },
    { _meta: { tool_name: "submit_result" } },
    {
      _meta: {
        codex_approval_kind: "mcp_tool_call",
        tool_name: "delegate_task",
      },
    },
    {
      requestedSchema: {
        type: "object",
        properties: { secret: { type: "string" } },
      },
    },
  ])
    assert.equal(
      approvalReply(
        { ...request, params: { ...request.params, ...fields } },
        allowed,
      ).response.result.action,
      "decline",
    );
  for (const method of [
    "item/commandExecution/requestApproval",
    "item/fileChange/requestApproval",
  ]) {
    assert.deepEqual(
      approvalReply({ id: 1, method, params: request.params }, allowed).response
        .result,
      { decision: "decline" },
    );
  }
  assert.deepEqual(
    approvalReply(
      { id: 1, method: "item/permissions/requestApproval" },
      allowed,
    ).response.result,
    { permissions: {}, scope: "turn" },
  );
  assert.equal(
    approvalReply(request, () => false).response.result.action,
    "decline",
  );
  const entry = {
    command: process.execPath,
    args: [
      "--mcp",
      "--client=codex",
      "--caller",
      "codex",
      "--credential",
      "d".repeat(64),
    ],
  };
  assert.ok(isSynapseRegistration(entry, process.execPath));
  assert.equal(
    isSynapseRegistration(
      { ...entry, env: { PATH: "replaced" } },
      process.execPath,
    ),
    false,
  );
});
test("legacy Codex projects fall back to a titled thread when the project RPC is missing", async () => {
  const missing = async () => {
    throw new CodexRpcError({ code: -32601, message: "Method not found" });
  };
  assert.equal(await projectFor(missing, process.cwd()), undefined);
  let title;
  await nameThread(
    async (method, p) => {
      assert.equal(method, "thread/name/set");
      title = p.name;
      return {};
    },
    "id",
    process.cwd(),
    "Check",
  );
  assert.match(title, /^\[[^\]]+\] Check$/);
});
