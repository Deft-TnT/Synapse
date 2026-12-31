const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
const { join, basename } = require("node:path");
const { createInterface } = require("node:readline");

const fixture = JSON.parse(process.env.SYNAPSE_TEST_FIXTURE);
const { root, project, mode, origin, target } = fixture;
const pathEqual = (a, b) =>
  process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
const wire = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const event = (s) => appendFileSync(join(root, "native.log"), s + "\n");

function control(request) {
  const p = spawnSync(fixture.engine, ["--synapse-control"], {
    input: JSON.stringify(request),
    env: process.env,
    encoding: "utf8",
  });
  assert.equal(p.status, 0, p.stderr);
  return JSON.parse(p.stdout);
}

if (process.argv.includes("--synapse-control")) {
  wire(control(JSON.parse(readFileSync(0, "utf8"))));
} else if (process.argv.includes("app-server")) {
  const config = {
    mcp_servers: {
      synapse: {
        command: process.execPath,
        args: [
          "--mcp",
          "--client=codex",
          "--caller",
          "codex",
          "--credential",
          "b".repeat(64),
        ],
      },
    },
  };
  const projectFile = join(root, "project.json");
  const counter = join(root, "codex-counter");
  let thread = 0;
  createInterface({ input: process.stdin }).on("line", (line) => {
    const req = JSON.parse(line);
    if (typeof req.id === "string" && req.id.startsWith("shell-")) {
      assert.deepEqual(req.result, { decision: "decline" });
      event("shell denied");
      const n = Number(req.id.slice(6));
      wire({
        id: "approval-" + n,
        method: "mcpServer/elicitation/request",
        params: {
          threadId: "codex-" + n,
          turnId: "turn-" + n,
          serverName: "synapse",
          mode: "form",
          _meta: {
            codex_approval_kind: "mcp_tool_call",
            tool_name: "submit_result",
          },
          requestedSchema: { type: "object", properties: {} },
        },
      });
      return;
    }
    if (typeof req.id === "string" && req.id.startsWith("approval-")) {
      assert.deepEqual(req.result, {
        action: "accept",
        content: {},
        _meta: null,
      });
      event("submit_result approved");
      const n = Number(req.id.slice(9));
      const poll = setInterval(() => {
        if (!existsSync(join(root, "finish-" + n))) return;
        clearInterval(poll);
        wire({
          method: "turn/completed",
          params: {
            threadId: "codex-" + n,
            turn: { id: "turn-" + n, status: "completed" },
          },
        });
      }, 25);
      poll.unref();
      return;
    }
    if (req.id == null) return;
    const p = req.params;
    let result = {};
    switch (req.method) {
      case "thread/unsubscribe":
        event("released " + p.threadId);
        break;
      case "config/read":
        result = { config };
        break;
      case "project/list":
        result = {
          data: existsSync(projectFile)
            ? [JSON.parse(readFileSync(projectFile, "utf8"))]
            : [],
          nextCursor: null,
        };
        break;
      case "project/create": {
        assert.equal(p.name, basename(project));
        assert.ok(pathEqual(p.roots[0].path, project));
        const made = { id: "project-fixture", name: p.name, roots: p.roots };
        writeFileSync(projectFile, JSON.stringify(made));
        result = { project: made };
        event(req.method);
        break;
      }
      case "thread/start":
        assert.ok(pathEqual(p.cwd, project));
        assert.equal(p.projectId, "project-fixture");
        thread =
          1 + (existsSync(counter) ? Number(readFileSync(counter, "utf8")) : 0);
        writeFileSync(counter, String(thread));
        result = {
          thread: { id: "codex-" + thread, projectId: p.projectId, cwd: p.cwd },
        };
        event(req.method);
        break;
      case "thread/name/set":
        assert.ok(p.name.startsWith("[" + basename(project) + "] "));
        event(req.method);
        break;
      case "turn/start": {
        const n = thread;
        assert.equal(p.threadId, "codex-" + n);
        const payload = JSON.parse(
          p.input[0].text.match(
            /<synapse_return_contract>(.+)<\/synapse_return_contract>/,
          )[1],
        );
        assert.equal(payload.tool, "submit_result");
        assert.deepEqual(Object.keys(payload.arguments.report).sort(), [
          "deviations",
          "files",
          "issues",
          "risks",
          "tests",
          "work",
        ]);
        result = { turn: { id: "turn-" + n } };
        event(req.method);
        wire({ id: req.id, result });
        wire({
          id: "shell-" + n,
          method: "item/commandExecution/requestApproval",
          params: { threadId: p.threadId, turnId: result.turn.id },
        });
        return;
      }
    }
    wire({ id: req.id, result });
  });
} else {
  const clients = [origin, target];
  const receipt = join(root, "harness-session");
  createInterface({ input: process.stdin }).on("line", (line) => {
    const req = JSON.parse(line),
      p = req.params ?? {};
    let result;
    switch (req.method) {
      case "synapse_context": {
        const now = new Date().toISOString();
        const originId = origin + "-source";
        const caller =
          p.agent === origin
            ? originId
            : target === "codex"
              ? "codex-1"
              : "harness-fresh";
        if (p.call.name === "delegate_task")
          assert.ok(
            !Object.hasOwn(p.call.arguments, "access") ||
              p.call.arguments.access === "read",
          );
        result = {
          providers: clients.map((id) => ({
            id,
            enabled: true,
            detected: true,
          })),
          sessions: [
            ...(target==="codex" && p.agent===target ? [{
              id:"codex:"+caller, source:"codex", cwd:project, updatedAt:now
            }] : []),
            {
              id: origin + ":" + originId + ":main",
              source: origin,
              cwd: mode === "antigravity" ? "friendly-label" : project,
              updatedAt: now,
            },
          ],
          named:
            p.agent === origin || target !== "deepseek" || existsSync(receipt)
              ? { client: p.agent, sessionId: caller }
              : null,
        };
        break;
      }
      case "synapse_open_session": {
        const checked = control({
          agent:p.agent, token:p.token, actor:p.actor, action:"status",
          params:{task_id:p.task_id},
        });
        assert.equal(p.target, checked.result.task.executor.client);
        assert.equal(p.id, checked.result.task.executor.sessionId);
        event("auto-open " + p.id + " refused");
        wire({id:req.id,error:{code:-32000,message:"fixture refused to open desktop"}});
        return;
      }
      case "synapse_start_deepseek": {
        assert.equal(target, "deepseek");
        assert.deepEqual(Object.keys(p).sort(), [
          "actor",
          "agent",
          "task_id",
          "token",
        ]);
        assert.equal(p.agent, origin);
        const checked = control({
          agent: p.agent,
          token: p.token,
          actor: p.actor,
          action: "status",
          params: { task_id: p.task_id },
        });
        assert.equal(checked.result.task.state, "DISPATCHED");
        assert.ok(pathEqual(checked.result.task.project, project));
        assert.match(checked.result.task.dispatch_prompt, /submit_result/);
        writeFileSync(receipt, p.task_id);
        event(req.method);
        result = { delivered: true, sessionId: "deepseek:harness-fresh" };
        break;
      }
      default:
        throw Error("Unexpected IPC method " + req.method);
    }
    wire({ id: req.id, result });
  });
}
