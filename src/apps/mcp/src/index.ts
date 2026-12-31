import packageInfo from "../package.json" with { type: "json" };
import { DiscoveryTransport } from "./discovery-transport.ts";
import { stopQueues } from "./queue.ts";
import { registerCollaboration } from "./collaboration.ts";
import { randomUUID } from "node:crypto";
import { McpServer, type RegisteredTool } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { registerHud } from "./legacy-hud.ts";
import {
  askHost,
  caller,
  hostSchema,
  launchedBy,
  type HostTool,
} from "./host-tools.ts";
import { engine, guarded } from "./reply.ts";
import { localWrite, readOnly } from "./schemas.ts";

if (process.argv[2] === "--synapse-workbench") {
  const { workbenchPipe } = await import("./workbench.ts");
  try {
    await workbenchPipe();
  } finally {
    engine.close();
  }
  process.exit(0);
}
if (process.argv[2] === "--synapse-usage") {
  const { command } = await import("./client-process.ts");
  const { agyUsage, agyNotice } = await import("./agy.ts");
  try {
    console.log(
      JSON.stringify(
        agyUsage(await command("antigravity", ["usage", "--json"])),
      ),
    );
  } catch (e) {
    console.log(
      JSON.stringify({
        notice: agyNotice(e).replace("agy models", "agy usage --json"),
      }),
    );
  }
  process.exit(0);
}
if (process.argv[2] === "--synapse-catalog") {
  try {
    const { catalog } = await import("./task-bridge.ts");
    const { agentIds } = await import("./task-schemas.ts");
    const agent = agentIds.find((id) => id === process.argv[3]);
    if (!agent) throw Error("Unknown client");
    const inspect = process.argv[4] === "--inspect";
    const result = inspect
      ? await (
          await import("./workbench-probe.ts")
        ).probeCatalog(agent, process.cwd(), process.argv[5])
      : await catalog(agent, process.cwd());
    console.log(JSON.stringify(result));
  } catch (e) {
    console.error(String(e));
    process.exitCode = 1;
  } finally {
    engine.close();
  }
  process.exit(process.exitCode ?? 0);
}
const collaborationOnly = !!process.env.SYNAPSE_CALLER;
let hostTools = collaborationOnly ? [] : ((await askHost()) ?? []);
/** How long a call that sends waits for its answer: the engine goes on
 * asking the app what became of it for 100 s, and its last question may
 * take 40 s more. */
const SEND_WAIT_MS = 150_000;
const hostInterval =
  Number(process.env.AGENTHUD_HOST_TOOLS_MS) > 0
    ? Number(process.env.AGENTHUD_HOST_TOOLS_MS)
    : 15_000;

const transport = collaborationOnly ? new DiscoveryTransport() : undefined;
serveStdio(
  () => {
    const server = new McpServer({
      name: collaborationOnly ? "synapse" : "agent-hud",
      version: packageInfo.version,
    });
    if (collaborationOnly) {
      transport!.listed = registerCollaboration(server);
      server.server.onclose = () => {
        stopQueues();
        engine.close();
      };
      return server;
    }
    registerHud(server);
    const hosted = new Map<
      string,
      { tool: HostTool; registered: RegisteredTool }
    >();
    /** Lists exactly `tools` of the host's, adding, replacing and removing as they changed. */
    const host = (tools: HostTool[]) => {
      const wanted = new Map(tools.map((tool) => [tool.name, tool]));
      for (const [name, entry] of hosted)
        if (JSON.stringify(wanted.get(name)) !== JSON.stringify(entry.tool)) {
          entry.registered.remove();
          hosted.delete(name);
        }
      for (const tool of tools) {
        if (hosted.has(tool.name)) continue;
        try {
          const registered = server.registerTool(
            tool.name,
            {
              description: tool.description,
              inputSchema: hostSchema(tool.inputSchema),
              annotations: tool.readOnly
                ? readOnly
                : { ...localWrite, idempotentHint: false },
            },
            (params, context) => {
              const named = caller(
                context.mcpReq._meta as Record<string, unknown> | undefined,
              );
              return guarded(
                "host_tool",
                {
                  name: tool.name,
                  arguments: params,
                  caller: named,
                  // Always, so the app can tell a client its hooks name (TRAE,
                  // Kimi, ...) or a Harness host its plugin noted from Claude
                  // Code's session id inherited through the environment by an
                  // agent or app started inside Claude Code.
                  parent: launchedBy,
                  // A call that sends gets a name of its own: when its answer
                  // does not come in time the engine asks the app what became
                  // of it, and the app never sends for one name twice.
                  ...(tool.readOnly ? {} : { call: randomUUID() }),
                },
                undefined,
                tool.readOnly ? undefined : SEND_WAIT_MS,
              );
            },
          );
          hosted.set(tool.name, { tool, registered });
        } catch {
          /* A name the relay's own tools already use stays theirs. */
        }
      }
    };
    host(hostTools);
    let asking = false;
    let closed = false;
    const watch = setInterval(async () => {
      if (asking) return;
      asking = true;
      const found = await askHost();
      asking = false;
      if (found && !closed) {
        hostTools = found;
        host(found);
      }
    }, hostInterval);
    watch.unref();
    server.server.onclose = () => {
      closed = true;
      stopQueues();
      clearInterval(watch);
      engine.close();
    };
    return server;
  },
  { transport },
);

process.once("exit", () => engine.close());
process.once("SIGINT", () => {
  engine.close();
  process.exit(0);
});
process.once("SIGTERM", () => {
  engine.close();
  process.exit(0);
});
