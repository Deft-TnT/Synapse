import { realpathSync } from "node:fs";
import type { Data } from "./native-clients.ts";

const tools = new Set([
  "submit_result",
  "report_blocker",
  "get_task_status",
  "list_agents",
  "list_sessions",
]);
const executable = (path: string) => {
  const real = realpathSync.native(path);
  return process.platform === "win32" ? real.toLowerCase() : real;
};

// The scope is the relay that the application installed. A project can
// configure another server under the same name, which does not qualify.
export function isSynapseRegistration(
  entry: Data | undefined,
  launcher: string | undefined,
) {
  const args = entry?.args;
  if (
    !launcher ||
    typeof entry?.command !== "string" ||
    entry.enabled === false ||
    entry.url ||
    (entry.environment_id && entry.environment_id !== "local") ||
    Object.keys(entry.env ?? {}).length ||
    entry.env_vars?.length ||
    !Array.isArray(args) ||
    args.length !== 6 ||
    args[0] !== "--mcp" ||
    args[1] !== "--client=codex" ||
    args[2] !== "--caller" ||
    args[3] !== "codex" ||
    args[4] !== "--credential" ||
    typeof args[5] !== "string" ||
    !/^[a-f0-9]{64}$/.test(args[5])
  )
    return false;
  try {
    return executable(entry.command) === executable(launcher);
  } catch {
    return false;
  }
}

/** Only Codex's privileged tool-call marker is accepted. A generic MCP form,
 * a URL or a similarly named server does not qualify for this response. */
export function approvalReply(
  request: Data,
  allowsTool: (request: Data) => boolean,
) {
  const { id, method, params } = request;
  if (method === "mcpServer/elicitation/request") {
    const schema = params?.requestedSchema;
    const accept =
      params?.serverName === "synapse" &&
      params.mode === "form" &&
      params._meta?.codex_approval_kind === "mcp_tool_call" &&
      tools.has(params._meta.tool_name) &&
      schema?.type === "object" &&
      schema.properties &&
      Object.keys(schema.properties).length === 0 &&
      !schema.required?.length &&
      allowsTool(params);
    return {
      response: {
        id,
        result: {
          action: accept ? "accept" : "decline",
          content: accept ? {} : null,
          _meta: null,
        },
      },
      denied: !accept,
    };
  }
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return {
        response: { id, result: { decision: "decline" } },
        denied: true,
      };
    case "item/permissions/requestApproval":
      return {
        response: { id, result: { permissions: {}, scope: "turn" } },
        denied: true,
      };
    case "item/tool/requestUserInput":
    case "applyPatchApproval":
    case "execCommandApproval":
      return {
        response: {
          id,
          error: { code: -32001, message: "User input required in the client" },
        },
        denied: true,
      };
    default:
      return {
        response: {
          id,
          error: { code: -32001, message: "User input required in the client" },
        },
        denied: false,
      };
  }
}
