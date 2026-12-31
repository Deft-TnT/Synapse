import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../src/task-bridge.ts";
test("catalog guidance distinguishes absent agy, a stopped service and a missing running Harness plugin", async () => {
  const agy = await catalog("antigravity", process.cwd(), true, {
    command: async () => {
      throw Object.assign(new Error(), { code: "ENOENT" });
    },
  });
  const offline = await catalog("deepseek", process.cwd(), false, {
    host: async () => {
      throw Error("pipe");
    },
  });
  const plugin = await catalog("deepseek", process.cwd(), false, {
    host: async () => ({ clients: [{ reason: "offline" }] }),
  });
  assert.match(agy.notice, /未检测到 Antigravity CLI/);
  assert.match(offline.notice, /协作投递服务/);
  assert.match(plugin.notice, /未检测到运行中的/);
  for (const item of [agy, offline, plugin]) {
    assert.deepEqual(item.models, []);
    assert.doesNotMatch(item.notice, /Agent HUD/);
  }
});

test("DSH live host awaiting sign-in is not a missing plugin", async () => {
  for (const row of [
    { models: [] },
    { reason: "DeepSeek Harness 模型目录尚未就绪" },
    { reason: "DeepSeek Harness has not listed its models yet" },
  ]) {
    const result = await catalog("deepseek", process.cwd(), false, {
      host: async () => ({ clients: [row] }),
    });
    assert.match(result.notice, /会话插件已在线.*模型目录尚未就绪/);
    assert.doesNotMatch(result.notice, /安装|Agent HUD/);
    assert.equal(result.unavailable, true);
  }
});
