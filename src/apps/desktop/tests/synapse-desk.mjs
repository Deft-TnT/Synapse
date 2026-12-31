import { verifyWorkbench } from "./workbench-test.mjs";
import assert from "node:assert/strict";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const fits = async (page) =>
  assert.equal(
    await page
      .locator(".workspace")
      .evaluate((m) => m.scrollWidth - m.clientWidth),
    0,
  );
export async function verifyInbox(page) {
  await page.bringToFront();
  await page.keyboard.press("Control+k");
  const search = page.getByLabel("搜索会话");
  assert.ok(await search.evaluate((n) => n === document.activeElement));
  await search.fill("任务 b CoDeX");
  assert.equal(await page.locator(".desk-row").count(), 1);
  await page.getByText("并发任务 B", { exact: true }).waitFor();
  await search.press("Escape");
  assert.equal(await page.locator(".desk-row").count(), 2);
  await page.getByLabel("筛选客户端").selectOption("antigravity");
  assert.equal(await page.locator(".desk-row").count(), 0);
  assert.equal(await page.locator(".agent-card").count(), 1);
  await page.getByLabel("筛选客户端").selectOption("all");
  await page.getByRole("button", { name: /待处理 0/ }).click();
  await button(page, "查看全部会话").click();
  await page.setViewportSize({ width: 800, height: 560 });
  await button(page, "展开额度").waitFor();
  await fits(page);
  await button(page, "会话用量 并发任务 A").click();
  await page.getByText("此会话没有可用的分轮记录。").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(
    await page
      .locator(".desk-row")
      .first()
      .evaluate((r) => r.getBoundingClientRect().bottom <= innerHeight),
  );
  await page.setViewportSize({ width: 1080, height: 720 });
  await button(page, "收起额度").waitFor();
  await fits(page);
  await button(page, "双端接力 并发任务 A").click();
  const dialog = page.getByRole("dialog", { name: "双端接力" });
  await dialog.waitFor();
  const input = dialog.getByRole("textbox");
  assert.ok(await button(dialog, "复制交接单").isDisabled());
  await input.fill("token=do-not-copy");
  assert.ok(await button(dialog, "复制交接单").isDisabled());
  assert.equal(await dialog.locator("pre").count(), 0);
  await input.fill("核对文件");
  await dialog.locator("summary").click();
  const preview = await dialog.locator("pre").innerText();
  const args = JSON.parse(preview.slice(preview.indexOf("{")));
  assert.equal(args.target, "antigravity");
  assert.equal(args.project_path, "D:/alpha");
  assert.equal(args.access, "read");
  assert.equal(args.review, false);
  assert.ok(!preview.includes("并发任务 A"));
  await dialog.getByLabel("在指定对话接收").check();
  const visible = await dialog.locator("pre").innerText();
  const handoff = JSON.parse(visible.slice(visible.indexOf("{")));
  assert.equal(handoff.delivery, "visible");
  assert.equal(handoff.model, undefined);
  assert.notEqual(handoff.message_id, args.message_id);
  await dialog.getByText(/5 分钟内有效/).waitFor();
  await page.keyboard.press("Control+3");
  assert.ok(await dialog.isVisible());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  console.log(
    "PASS · inbox, client filter, compact 800px layout, search, relay redaction and keyboard focus",
  );
}

export async function verifyDesktop(browser, url, snapshot) {
  const ctx = await browser.newContext({
    colorScheme: "dark",
    reducedMotion: "reduce",
    viewport: { width: 1080, height: 720 },
  });
  ctx.setDefaultTimeout(8000);
  await ctx.addInitScript((data) => {
    localStorage.setItem("synapse.checkUpdatesAtStartup", "false");
    let cid = 0;
    window.calls = [];
    window.isTauri = true;
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (v) => window.copied.push(v) },
    });
    data.mode = "live";
    data.settings.agentMessages = true;
    data.sessions = [
      {
        ...data.sessions[0],
        id: "wait",
        source: "antigravity",
        title: "核对部署",
        cwd: "F:\\work\\project",
        state: "running",
        contextFill: 0.87,
        tokens: 16000,
        liveFacts: { requests: [{ kind: "permission" }] },
      },
      ...data.sessions,
    ];
    const now = Date.now();
    const task = {
      project: "F:\\work\\project",
      state: "COMPLETED",
      origin: { client: "codex", sessionId: "session" },
      executor: { client: "antigravity", sessionId: "worker" },
      round: 0,
      review: false,
    };
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => ++cid,
      invoke: async (cmd, args) => {
        if (cmd === "startup_mode") return { demo: false };
        if (cmd === "synapse_main_ready") return false;
        if (cmd === "window_activity") return { active: true };
        if (cmd === "cached_snapshot") return { snapshot: data, error: null };
        if (cmd === "desktop_preferences")
          return { revision: 0, values: { theme: "dark" } };
        if (cmd === "plugin:app|version") return "2.0.0";
        if (cmd === "collaboration_auto_open_session") {
          if (typeof args?.enabled === "boolean")
            window.autoLaunch = args.enabled;
          return !!window.autoLaunch;
        }
        if (cmd === "client_launcher") return {};
        if (cmd === "collaboration_receipts") return [];
        if (cmd === "collaboration_open_original") {
          window.original = args;
          return null;
        }
        if (cmd === "native_request" && args.method === "session_detail") {
          window.usageRequest = args.params;
          return {
            usage: {
              input: 300,
              output: 120,
              reasoning: 80,
              cacheRead: 600,
              cacheWrite: 100,
              total: 1200,
            },
            turnCount: 3,
            contextTokens: 8700,
            contextFill: 0.87,
            turnBars: {
              by: "prompt",
              count: 3,
              own: {
                input: [200, 80, 20],
                output: [90, 10, 20],
                cacheWrite: [0, 100, 0],
              },
              subagents: { reasoning: [0, 80, 0] },
              compacted: [0],
            },
          };
        }
        if (cmd === "synapse_task_feed")
          return {
            revision: 4,
            counts: { WAITING_APPROVAL: 1, COMPLETED: 2, AWAITING_RECEIVER: 1 },
          };
        if (cmd === "workbench_action") {
          (window.actions ??= []).push(args);
          if (args.action === "check")
            return {
              configured: true,
              skill: true,
              project: args.input.project.toLowerCase(),
              catalog: { models: [{ id: "test-light", efforts: ["low"] }] },
            };
          if (args.action === "receipt")
            return { found: true, report: { work: "回执找回测试" } };
          return { ids: ["second"] };
        }
        if (cmd === "collaboration_tasks")
          return [
            {
              ...task,
              task_id: "claim",
              title: "指定对话验证",
              updated_at: now - 5 * 60_000,
              state: "AWAITING_RECEIVER",
              route: "visible",
              receiver_until: Date.now() + 290000,
              executor: { client: "antigravity", sessionId: null },
            },
            {
              ...task,
              task_id: "blocked",
              title: "等待工具权限",
              updated_at: now - 15 * 60_000,
              state: "WAITING_APPROVAL",
            },
            {
              ...task,
              task_id: "first",
              title: "第一轮",
              updated_at: now - 44 * 60_000,
            },
            {
              ...task,
              task_id: "refused",
              title: "原窗口占用，未发出",
              state: "FAILED",
              updated_at: now - 22 * 60_000,
              continued_from_task_id: "second",
              executor: { client: "antigravity", sessionId: null },
            },
            {
              ...task,
              task_id: "second",
              task: "检查同目录项目 token=fake_fixture",
              receipt: {
                route: "cli",
                session_id: "worker",
                project_id: "project-native",
              },
              title: "第二轮",
              evidence: {
                model: "test-low",
                effort: "low",
                usage: { input: 11000, output: 30, cached: 9000 },
              },
              model_status: "VERIFIED",
              handoff_chars: 39,
              continued_from_task_id: "first",
              updated_at: now - 33 * 60_000,
              started_at: 18000,
              finished_at: 102000,
              report: {
                work: "复核完成，两个客户端都可以续接。token=fake_fixture",
                risks: ["沙箱冷启动可能较慢"],
                tests: [
                  { outcome: "passed" },
                  { outcome: "skipped", command: "启动测试", details: "离线" },
                ],
              },
              model_status: "VERIFIED",
              scoped_diff: { files: [], patch: "" },
            },
          ];
        if (cmd === "collaboration_settings") {
          if (args.action === "catalog") {
            window.calls.push("catalog");
            if (!window.signedIn)
              return { models: [], notice: "CLI 尚未登录", unavailable: true };
            return {
              models: [
                { id: "gemini-helium-high", efforts: ["high"] },
                { id: "gemini-helium-low", efforts: ["low"] },
              ],
            };
          }
          return { defaults: {}, installation: { configured: true } };
        }
        if (cmd === "synapse_agy_usage" && args.refresh) {
          window.calls.push("usage");
          return {
            observedAt: new Date().toISOString(),
            buckets: [
              { id: "gm", pool: "gemini", seconds: 18000, remaining: 37 },
              { id: "tp", pool: "3p", seconds: 604800, remaining: 93 },
            ],
          };
        }
        return null;
      },
    };
  }, snapshot);
  try {
    const page = await ctx.newPage(),
      errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url);
    await button(page, "读取额度").waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    const first = page.locator(".desk-row").first();
    await first.getByText("等待授权").waitFor();
    await first.getByText("上下文 87%").waitFor();
    await button(page, "双端接力 核对部署").click();
    const route = page.getByRole("dialog", { name: "双端接力" });
    const automatic = route.getByLabel("派发后自动打开执行会话（全局设置）");
    await route.getByText(/同目录的 Codex 项目/).waitFor();
    await automatic.check();
    await route.getByLabel("在指定对话接收").check();
    assert.equal(await automatic.count(), 0);
    await route.getByLabel("在指定对话接收").uncheck();
    await route.locator(".relay-auto input:checked").waitFor();
    await automatic.uncheck();
    await page.keyboard.press("Escape");
    await route.waitFor({ state: "hidden" });
    console.log(
      "PASS · project guard, Codex auto-open preference and explicit visible route",
    );
    assert.equal(await page.evaluate(() => window.usageRequest), undefined);
    await first.getByRole("button", { name: "会话用量 核对部署" }).click();
    const metrics = page.getByRole("dialog", { name: "会话用量" });
    const chart = metrics.getByRole("slider");
    await chart.waitFor();
    assert.deepEqual(await page.evaluate(() => window.usageRequest), {
      id: "wait",
      source: "antigravity",
      usageOnly: true,
    });
    await metrics.getByText("60%", { exact: true }).waitFor();
    assert.equal(
      await chart.getAttribute("aria-valuetext"),
      "第 3 轮 · 新增 40",
    );
    await button(metrics, "定位峰值").click();
    assert.equal(
      await chart.getAttribute("aria-valuetext"),
      "第 1 轮 · 新增 290 · 已压缩",
    );
    await chart.press("ArrowRight");
    await metrics.getByText(/其中子任务新增 80/).waitFor();
    await chart.press("End");
    assert.equal(await chart.getAttribute("aria-valuenow"), "3");
    await page.keyboard.press("Escape");
    await metrics.waitFor({ state: "hidden" });
    console.log(
      "PASS · usage-only request, cache math, peak and keyboard chart navigation",
    );
    await button(page, "读取额度").click();
    await page.getByText("37% 剩余").waitFor();
    await button(page, "其他模型").click();
    await page.getByText("93% 剩余").waitFor();
    assert.equal(await page.getByText("37% 剩余").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.calls), ["usage"]);
    await page
      .getByLabel("筛选项目")
      .selectOption({ label: "F:\\work\\project" });
    assert.equal(await page.locator(".desk-row").count(), 1);
    await page.keyboard.press("Control+2");
    await page
      .locator(".task-badge")
      .getByText("2", { exact: true })
      .or(page.locator(".task-badge").filter({ hasText: "2" }))
      .waitFor();
    await verifyWorkbench(page);
    await button(page, "全部记录").click();
    await button(page, "待处理 2").click();
    await page
      .locator(".receipt summary strong")
      .filter({ hasText: "指定对话验证" })
      .click();
    await button(page, "复制领取指令").click();
    const [instruction] = await page.evaluate(() => window.copied.splice(0));
    assert.match(instruction, /accept_task/);
    assert.match(instruction, /内置 MCP 工具目录.*submit_result/);
    assert.deepEqual(JSON.parse(instruction.slice(instruction.indexOf("{"))), {
      task_id: "claim",
      project_path: "F:\\work\\project",
    });
    console.log(
      "PASS · visible chat invitation carries only the task id and shared root",
    );
    await page
      .locator(".receipt summary strong")
      .filter({ hasText: "等待工具权限" })
      .click();
    await page.locator(".next-step").filter({ hasText: "核对工具" }).waitFor();
    assert.equal(await page.locator(".receipt").count(), 2);
    await button(page, "显示所有状态").click();
    assert.equal(await page.locator(".task-outcome").count(), 0);
    await page
      .locator(".receipt summary strong")
      .filter({ hasText: "原窗口占用，未发出" })
      .click();
    const outcome = page.getByRole("region", { name: "执行端回传" });
    await outcome.getByText("耗时 1分 24秒").waitFor();
    await outcome.getByText("测试通过 1/2").waitFor();
    await outcome.getByText("需留意 2 项 · 风险").click();
    await outcome.getByText("测试跳过").waitFor();
    await button(outcome, "复制结论").click();
    assert.deepEqual(await page.evaluate(() => window.copied.splice(0)), [
      "复核完成，两个客户端都可以续接。[REDACTED]",
    ]);
    const entry = page.locator(".receipt-line").filter({ has: outcome });
    await entry.getByText("已核对项目").waitFor();
    await entry.getByText("查看交接内容与会话编号").click();
    await entry.getByText("project-native", { exact: true }).waitFor();
    await button(entry, "反重力 · 打开原对话").click();
    assert.deepEqual(await page.evaluate(() => window.original), {
      taskId: "second",
    });
    await entry.getByText("已请求在终端打开原对话").waitFor();
    await entry.getByText("检查同目录项目 [REDACTED]").waitFor();
    assert.equal(await entry.locator("pre").count(), 0);
    await entry.getByText("模型验证与审计记录").click();
    await entry.locator(".task-evidence pre").waitFor();
    await entry.getByText("专属 Diff · 0 个文件").click();
    await entry.getByText("本轮无工作区改动").waitFor();
    assert.ok(!(await entry.innerText()).includes("fake_fixture"));
    await fits(page);
    console.log(
      "PASS · task result, missing checks, duration, sanitized copy, lazy report and diff",
    );
    await button(page, "接着上轮").click();
    const dialog = page.getByRole("dialog", { name: "续接上一轮" });
    await button(dialog, "风险审查").click();
    await button(dialog, "选用低强度模型").click();
    await dialog.getByText("CLI 尚未登录").waitFor();
    assert.ok(await button(dialog, "复制交接单").isDisabled());
    assert.equal(await dialog.locator("pre").count(), 0);
    await page.evaluate(() => (window.signedIn = true));
    await button(dialog, "选用低强度模型").click();
    await dialog.getByLabel("本次交接模型").waitFor();
    await button(dialog, "复制交接单").click();
    await button(dialog, "已复制交接单").click();
    const items = await page.evaluate(() => window.copied);
    assert.equal(items.length, 2);
    assert.equal(items[0], items[1]);
    const args = JSON.parse(items[0].slice(items[0].indexOf("{")));
    assert.equal(args.continue_task_id, "second");
    assert.equal(args.effort, "low");
    assert.equal(args.model, "gemini-helium-low");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+3");
    await page
      .locator(".settings-group .receipt summary")
      .filter({ hasText: "Antigravity" })
      .click();
    await button(page, "查询模型和推理等级").click();
    const model = page.getByLabel("Antigravity 默认模型", { exact: true });
    await model.selectOption("gemini-helium-high");
    await button(page, "最低强度").click();
    assert.equal(await model.inputValue(), "gemini-helium-low");
    assert.equal(
      await page
        .getByLabel("Antigravity 推理等级", { exact: true })
        .inputValue(),
      "low",
    );
    await fits(page);
    assert.deepEqual(errors, []);
    console.log(
      "PASS · simulated desktop, quota pools, context, project filter, low-effort failure and recovery, latest continuation, idempotent clipboard",
    );
  } finally {
    await ctx.close();
  }
}
