import { visibleHandoff } from "./fixtures/visible-handoff.mjs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const extension = process.platform === "win32" ? ".exe" : "";
const engine = join(
  process.env.CARGO_TARGET_DIR ?? resolve("target"),
  "debug",
  "agent-hud-engine" + extension,
);
const fixtureFile = new URL("./fixtures/synapse-host.cjs", import.meta.url);
const entry = new URL("../src/index.ts", import.meta.url);

for (const [origin, target] of [
  ["antigravity", "codex"],
  ["deepseek", "codex"],
  ["codex", "deepseek"],
]) {
  test(
    "real MCP stdio + SQLite; simulated " + origin + " → " + target,
    {
      skip:
        !existsSync(engine) &&
        "Build the Rust engine first (pnpm test runs Cargo first).",
      timeout: 115_000,
    },
    async (t) => {
      const root = mkdtempSync(
        join(realpathSync.native(tmpdir()), "synapse-relay-"),
      );
      const project = join(root, "MixedCase", "NewProject"),
        install = join(root, "install");
      const data = join(root, "data");
      mkdirSync(project, { recursive: true });
      mkdirSync(install);
      const env = {
        ...process.env,
        AGENTHUD_DATA_DIR: data,
        CODEX_HOME: join(root, "codex-home"),
        SYNAPSE_TEST_FIXTURE: JSON.stringify({
          root,
          project,
          engine,
          origin,
          target,
          mode: origin,
        }),
      };
      const init = spawnSync(engine, ["--synapse-control"], {
        env,
        input: "{}",
        encoding: "utf8",
      });
      assert.equal(init.status, 0, init.stderr);
      if (origin === "antigravity") {
        const prefs = new DatabaseSync(
          join(data, "collaboration", "collaboration.sqlite"),
        );
        prefs.exec(
          "CREATE TABLE IF NOT EXISTS prefs(agent TEXT PRIMARY KEY, body TEXT NOT NULL)",
        );
        prefs
          .prepare("INSERT INTO prefs VALUES(?,?)")
          .run("_global", '{"auto_open_session":true}');
        prefs.close();
      }
      const credentials = {
        [origin]: "a".repeat(64),
        [target]: "b".repeat(64),
      };
      for (const [agent, value] of Object.entries(credentials))
        writeFileSync(join(data, "collaboration", agent + ".key"), value);
      const shim = join(install, "host" + extension);
      const build = spawnSync(
        process.env.BUN_EXECUTABLE ?? "bun",
        ["build", "--compile", fileURLToPath(fixtureFile), "--outfile", shim],
        { encoding: "utf8" },
      );
      assert.equal(build.status, 0, build.stderr);
      const clients = [];
      t.after(async () => {
        await Promise.allSettled(clients.map((c) => c.close()));
        rmSync(root, {
          recursive: true,
          force: true,
          maxRetries: 20,
          retryDelay: 100,
        });
      });
      async function connect(agent) {
        const c = new Client({ name: "fixture-" + agent, version: "1" });
        clients.push(c);
        const launch = {
          ...env,
          SYNAPSE_CALLER: agent,
          SYNAPSE_CREDENTIAL: credentials[agent],
          AGENTHUD_ENGINE: shim,
          SYNAPSE_LAUNCHER: shim,
          SYNAPSE_CODEX_BIN: shim,
          AGENTHUD_MCP_CLIENT: agent,
        };
        delete launch.CODEX_THREAD_ID;
        delete launch.CLAUDE_CODE_SESSION_ID;
        delete launch.ANTIGRAVITY_CONVERSATION_ID;
        await c.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [
              "--import",
              import.meta.resolve("tsx"),
              fileURLToPath(entry),
            ],
            cwd: install,
            env: launch,
          }),
        );
        return c;
      }
      const sender = await connect(origin);
      const receiver = await connect(target);
      const call = async (c, name, args) => {
        const answer = await c.callTool({ name, arguments: args });
        assert.ok(!answer.isError, answer.content?.[0]?.text);
        return answer.structuredContent;
      };
      const tools = (await sender.listTools()).tools;
      assert.deepEqual(tools.map((v) => v.name).sort(), [
        ...(["codex", "antigravity"].includes(origin) ? ["accept_task"] : []),
        "await_task_result",
        "cancel_task",
        "delegate_task",
        "get_agent_quota",
        "get_available_models",
        "get_default_model",
        "get_task_status",
        "list_agents",
        "list_sessions",
        "open_agent_session",
        "report_blocker",
        "request_revision",
        "submit_result",
        "submit_review",
      ]);
      const wait = tools.find((v) => v.name === "await_task_result");
      assert.equal(wait.inputSchema.properties.wait_ms.maximum, 25_000);
      const task = {
        message_id: "one",
        target,
        project_path: project,
        title: "fixture",
        requirement: "only task delta",
        task: "write a fixture",
        acceptance: ["change exists"],
        wait_mode: "await",
      };
      if (target === "deepseek") {
        for (const key of ["title", "requirement", "acceptance"])
          delete task[key];
        task.access = "read";
        task.review = false;
        delete task.message_id;
      }
      if (origin === "deepseek" && process.platform === "win32")
        task.project_path = "\\\\?\\" + project.toUpperCase();
      const first = await call(sender, "delegate_task", task);
      assert.equal(first.status, "RUNNING");
      assert.ok(first.message_id);
      const id = first.task_id,
        key = { task_id: id, binding_token: first.binding_token };
      assert.match(first.binding_token, /^[a-f0-9-]{36}$/);
      assert.equal(
        (await call(sender, "get_task_status", { task_id: id })).task.state,
        "EXECUTING",
      );
      if (target === "codex") {
        const log = readFileSync(join(root, "native.log"), "utf8");
        assert.doesNotMatch(log, /auto-open/);
        assert.match(
          readFileSync(join(root, "native.log"), "utf8"),
          /project\/create\s+thread\/start\s+thread\/name\/set\s+turn\/start\s+shell denied\s+submit_result approved/,
        );
        assert.equal(
          (await call(sender, "await_task_result", { ...key, wait_ms: 200 }))
            .status,
          "RUNNING",
        );
      } else {
        assert.equal(readFileSync(join(root, "harness-session"), "utf8"), id);
      }
      const next =
        target === "codex"
          ? await call(sender, "delegate_task", {
              ...task,
              message_id: "queue",
              title: "queue",
            })
          : null;
      if (next)
        assert.equal(
          (
            await call(sender, "get_task_status", {
              task_id: next.task_id,
              binding_token: next.binding_token,
            })
          ).task.state,
          "QUEUED",
        );
      if (target === "codex") writeFileSync(join(project, "delta"), "new");
      const report = {
        work: "fixture",
        files: ["delta"],
        tests: [{ command: "check", outcome: "passed", details: "ok" }],
        issues: [],
        deviations: [],
        risks: [],
      };
      await call(receiver, "submit_result", {
        task_id: id,
        message_id: "r",
        report,
      });
      if (target === "codex") writeFileSync(join(root, "finish-1"), "");
      const resumed = await call(sender, "await_task_result", key);
      if (target === "codex") {
        assert.equal(resumed.task.state, "REVIEWING");
        assert.equal(resumed.task.scoped_diff.files[0].path, "delta");
        const record = () => readFileSync(join(root, "native.log"), "utf8");
        for (let i = 0; i < 100; i++) {
          const log = record();
          if (
            log.includes("released codex-1") &&
            (origin !== "antigravity" || log.includes("auto-open codex-1"))
          )
            break;
          await sleep(50);
        }
        assert.match(record(), /released codex-1/);
        if (origin === "antigravity") {
          assert.match(
            record(),
            /released codex-1[\s\S]+auto-open codex-1 refused/,
          );
          assert.equal(record().split("auto-open codex-1").length, 2);
        } else assert.doesNotMatch(record(), /auto-open/);
      } else {
        assert.equal(resumed.task.state, "COMPLETED");
        assert.equal(resumed.task.scoped_diff.files.length, 0);
      }
      assert.equal(
        (await call(sender, "get_task_status", { task_id: id })).task.report
          .work,
        "fixture",
      );
      if (target === "codex") {
        const done = await call(sender, "submit_review", {
          ...key,
          message_id: "audit",
          audit: { passed: true, checks: ["inspected delta"], findings: [] },
        });
        assert.equal(done.task.state, "COMPLETED");
      }
      const retry = await call(sender, "delegate_task", {
        ...task,
        message_id: first.message_id,
        project_path: project,
      });
      assert.equal(retry.task_id, id);
      assert.equal(retry.binding_token, first.binding_token);
      if (next) {
        const queued = {
          task_id: next.task_id,
          binding_token: next.binding_token,
        };
        for (let i = 0; i < 30; i++) {
          if (
            (await call(sender, "get_task_status", queued)).task.state ===
            "EXECUTING"
          )
            break;
          await sleep(200);
        }
        assert.equal(
          (await call(sender, "get_task_status", queued)).task.state,
          "EXECUTING",
        );
        assert.equal(
          (
            readFileSync(join(root, "native.log"), "utf8").match(
              /project\/create/g,
            ) ?? []
          ).length,
          1,
        );
        assert.equal(
          (
            await call(sender, "cancel_task", {
              ...queued,
              project_path: project,
              message_id: "stop-queued",
            })
          ).task.state,
          "CANCELLED",
        );
      }
      if (origin === "antigravity")
        await visibleHandoff({ call, sender, receiver, root, project, report });
    },
  );
}
