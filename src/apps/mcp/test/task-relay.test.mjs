import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const bin = "agent-hud-engine" + (process.platform === "win32" ? ".exe" : "");
const engine = join(
  process.env.CARGO_TARGET_DIR ?? resolve("target"),
  "debug",
  bin,
);
for (const target of ["deepseek", "codex"])
  test(
    "real MCP stdio + SQLite, simulated Antigravity → " + target,
    {
      skip:
        !existsSync(engine) &&
        "Build the Rust engine first (pnpm test runs Cargo first).",
      timeout: 65000,
    },
    async (t) => {
      const root = mkdtempSync(join(tmpdir(), "synapse-relay-")),
        project = join(root, "project"),
        data = join(root, "data");
      mkdirSync(project);
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const env = { ...process.env, AGENTHUD_DATA_DIR: data };
      const init = spawnSync(engine, ["--synapse-control"], {
        env,
        input: "{}",
        encoding: "utf8",
      });
      assert.equal(init.status, 0, init.stderr);
      const credentials = {
        antigravity: "a".repeat(64),
        [target]: "b".repeat(64),
      };
      for (const [agent, value] of Object.entries(credentials))
        writeFileSync(join(data, "collaboration", agent + ".key"), value);
      const source = join(root, "fake.cjs"),
        shim = join(
          root,
          "host" + (process.platform === "win32" ? ".exe" : ""),
        );
      writeFileSync(
        source,
        `const {spawnSync}=require("node:child_process");const {readFileSync}=require("node:fs");
  if(process.argv.includes("--synapse-control")){
    const p=spawnSync(${JSON.stringify(engine)},["--synapse-control"],{input:readFileSync(0),env:process.env});process.stdout.write(p.stdout);process.exit(p.status);
  }
  if(process.argv.includes("app-server")){
    const {appendFileSync}=require("node:fs");
    require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
      const r=JSON.parse(line);if(r.id==null)return;
      let result={};
      if(r.method==="config/read")result={config:{}};
      if(r.method==="model/list")result={data:[]};
      if(r.method==="thread/start"){if(r.params.cwd.toLowerCase()!==${JSON.stringify(project)}.toLowerCase())throw Error("wrong project");result={thread:{id:"codex-session"}};appendFileSync(${JSON.stringify(join(root, "native.log"))},r.method+"\\n");}
      if(r.method==="turn/start"){if(r.params.threadId!=="codex-session" || !r.params.input[0].text.includes("submit_result"))throw Error("missing contract");result={turn:{id:"turn"}};appendFileSync(${JSON.stringify(join(root, "native.log"))},r.method+"\\n");}
      process.stdout.write(JSON.stringify({id:r.id,result})+"\\n");
    });
  } else {
  const clients=["antigravity",${JSON.stringify(target)}];
  require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
    const req=JSON.parse(line), p=req.params||{};let result;
    if(req.method==="host_tools") result={tools:[]};
    else if(req.method==="synapse_context")result={providers:clients.map(id=>({id,enabled:true,detected:true})),sessions:clients.map(id=>({id:id+"-session",source:id,cwd:(id==="antigravity" && ${target === "codex"} ? "friendly-label" : ${JSON.stringify(project)}),updatedAt:new Date().toISOString()}))};
    else if(p.name==="list_models")result={clients:[{client:"deepseek",models:[{id:"harness/model"}]}]};
    else if(p.name==="start_session")result={delivered:true,sessionId:"deepseek:deepseek-session"};
    process.stdout.write(JSON.stringify({id:req.id,result})+"\\n");
  }); }`,
      );
      const build = spawnSync(
        process.env.BUN_EXECUTABLE ?? "bun",
        ["build", "--compile", source, "--outfile", shim],
        { encoding: "utf8" },
      );
      assert.equal(build.status, 0, build.stderr);
      async function client(agent) {
        const client = new Client({ name: "fixture-" + agent, version: "1" });
        const launch = {
          ...env,
          SYNAPSE_CALLER: agent,
          SYNAPSE_CREDENTIAL: credentials[agent],
          AGENTHUD_ENGINE: shim,
          SYNAPSE_CODEX_BIN: shim,
          AGENTHUD_MCP_CLIENT: agent,
        };
        delete launch.CODEX_THREAD_ID;
        delete launch.CLAUDE_CODE_SESSION_ID;
        delete launch.ANTIGRAVITY_CONVERSATION_ID;
        await client.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [
              "--import",
              import.meta.resolve("tsx"),
              fileURLToPath(new URL("../src/index.ts", import.meta.url)),
            ],
            cwd: agent === "antigravity" && target === "codex" ? root : project,
            env: launch,
          }),
        );
        return client;
      }
      const sender = await client("antigravity"),
        receiver = await client(target);
      try {
        const call = async (c, name, args) => {
          const result = await c.callTool({ name, arguments: args });
          assert.ok(!result.isError, result.content?.[0]?.text);
          return result.structuredContent;
        };
        const tools = (await sender.listTools()).tools;
        assert.equal(tools.filter((t) => t.name === "list_sessions").length, 1);
        assert.ok(
          !tools.some((t) => ["hud_sessions", "get_hud"].includes(t.name)),
        );
        const first = await call(sender, "delegate_task", {
          message_id: "delegate-1",
          target,
          project_path: project,
          title: "fixture",
          requirement: "only task delta",
          task: "write a fixture",
          acceptance: ["change exists"],
          wait_mode: "await",
        });
        assert.equal(first.status, "RUNNING");
        const id = first.task_id;
        const origin = first.binding_token
          ? { binding_token: first.binding_token }
          : {};
        if (target === "codex") assert.ok(first.binding_token);
        const next = await call(sender, "delegate_task", {
          message_id: "delegate-queue",
          target,
          project_path: project,
          title: "next",
          requirement: "second baseline",
          task: "write another fixture",
          acceptance: ["separate delta"],
          wait_mode: "await",
        });
        assert.equal(next.status, "RUNNING");
        assert.equal(
          (
            await call(sender, "get_task_status", {
              ...(next.binding_token
                ? { binding_token: next.binding_token }
                : {}),
              task_id: next.task_id,
            })
          ).task.state,
          "QUEUED",
        );
        assert.equal(
          (await call(receiver, "get_task_status", { task_id: id })).task.state,
          "EXECUTING",
        );
        writeFileSync(join(project, "delta"), "new");
        const report = {
          work: "fixture",
          files: ["delta"],
          tests: [{ command: "fixture", outcome: "passed", details: "ok" }],
          issues: [],
          deviations: [],
          risks: [],
        };
        await call(receiver, "submit_result", {
          task_id: id,
          message_id: "r",
          report,
        });
        const resumed = await call(sender, "await_task_result", {
          ...origin,
          task_id: id,
        });
        assert.equal(resumed.task.state, "REVIEWING");
        assert.equal(resumed.task.scoped_diff.files[0].path, "delta");
        const done = await call(sender, "submit_review", {
          ...origin,
          task_id: id,
          message_id: "audit",
          audit: { passed: true, checks: ["inspected delta"], findings: [] },
        });
        assert.equal(done.task.state, "COMPLETED");
        if (target === "codex")
          assert.match(
            readFileSync(join(root, "native.log"), "utf8"),
            /thread\/start\s+turn\/start/,
          );
        let state;
        for (let i = 0; i < 40; i++) {
          state = (
            await call(sender, "get_task_status", {
              ...(next.binding_token
                ? { binding_token: next.binding_token }
                : {}),
              task_id: next.task_id,
            })
          ).task.state;
          if (state === "EXECUTING") break;
          await new Promise((r) => setTimeout(r, 150));
        }
        assert.equal(state, "EXECUTING");
        await call(sender, "cancel_task", {
          ...(next.binding_token ? { binding_token: next.binding_token } : {}),
          task_id: next.task_id,
          message_id: "stop-queued-fixture",
        });
        assert.equal(
          (await call(sender, "get_task_status", { ...origin, task_id: id }))
            .task.state,
          "COMPLETED",
        );
      } finally {
        await Promise.allSettled([sender.close(), receiver.close()]);
      }
    },
  );
