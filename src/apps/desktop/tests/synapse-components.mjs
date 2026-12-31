import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { verifyAnchor } from "./strip-anchor.mjs";
import { verifyStrip } from "./workbench-test.mjs";
import { verifyInbox, verifyDesktop } from "./synapse-desk.mjs";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const registry = [
  { id: "antigravity", name: "Antigravity" },
  { id: "codex", name: "Codex" },
  { id: "deepseek", name: "DeepSeek Harness" },
  { id: "claude", name: "Claude Code" },
];
const names = registry.map((a) => a.name);
const start = new Date(Date.now() - 9000).toISOString();
const row = (id, title) => ({
  id,
  title,
  source: "codex",
  model: "model-a",
  project: "D:/alpha",
  state: "running",
  updatedAt: start,
  liveFacts: { turnId: id, turnStartedAt: start },
});
const snapshot = {
  schemaVersion: 1,
  mode: "demo",
  settings: {},
  generatedAt: start,
  sessions: [
    row("a", "并发任务 A"),
    row("a", "并发任务 A"),
    row("b", "并发任务 B"),
  ],
  providers: registry.map((a) => ({ ...a, enabled: true, detected: true })),
  quotas: [
    {
      id: "codex-five",
      name: "5h limit",
      vendor: "codex",
      windowDurationSeconds: 18000,
      usedPercent: 43,
      resetAt: null,
    },
    {
      id: "codex-week",
      name: "Weekly limit",
      vendor: "codex",
      windowDurationSeconds: 604800,
      usedPercent: 20,
      resetAt: null,
    },
  ],
  billing: [],
  connection: {},
  islandEvents: { items: [] },
};
const calls = [];
const server = createServer(async (req, res) => {
  if (req.url === "/__bridge") {
    let body = "";
    for await (const b of req) body += b;
    const { method, params } = JSON.parse(body);
    calls.push({ method, params });
    if (method === "set_provider")
      snapshot.providers.find((a) => a.id === params.id).enabled =
        params.enabled;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        result: method.startsWith("open_") ? { opened: true } : snapshot,
      }),
    );
    return;
  }
  const path = new URL(req.url, "http://localhost").pathname;
  const f = resolve(
    root,
    "." + (path === "/" ? "/index.html" : decodeURIComponent(path)),
  );
  if (!f.startsWith(resolve(root) + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const content = await readFile(f);
    res.setHeader(
      "Content-Type",
      {
        ".js": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".png": "image/png",
      }[extname(f)] || "application/octet-stream",
    );
    res.end(content);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.SYNAPSE_TEST_BROWSER || undefined,
    headless: true,
    args: [
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--disable-background-timer-throttling",
    ],
  });
  const ctx = await browser.newContext({
    colorScheme: "light",
    viewport: { width: 1080, height: 720 },
  });
  ctx.setDefaultTimeout(12000);
  const url = "http://127.0.0.1:" + server.address().port;
  await verifyAnchor(browser, url, snapshot);
  const [main, strip, notice] = await Promise.all([
    ctx.newPage(),
    ctx.newPage(),
    ctx.newPage(),
  ]);
  const errors = [];
  for (const page of [main, strip, notice])
    page.on("pageerror", (e) => errors.push(String(e)));
  await Promise.all([
    main.goto(url),
    strip.goto(url + "/?surface=strip"),
    notice.goto(url + "/?surface=notice"),
  ]);
  const intro = main.getByRole("dialog", { name: "思脉星轨 · 四端汇流" });
  await intro.waitFor();
  await main.waitForFunction(
    () => document.querySelector(".launch-intro")?.dataset.playing === "true",
  );
  assert.equal(await intro.locator(".launch-star").count(), 4);
  await main.keyboard.press("Escape");
  await intro.waitFor({ state: "hidden", timeout: 800 });
  await main.locator(".task").first().waitFor();
  assert.equal(await main.locator(".task").count(), 2);
  await main.getByText("5 小时额度", { exact: true }).waitFor();
  await main.getByText("每周额度", { exact: true }).waitFor();
  await verifyInbox(main);
  assert.equal(
    await main
      .locator(".workspace")
      .evaluate((e) => getComputedStyle(e).overflowY),
    "auto",
  );
  assert.equal(
    await main
      .getByLabel("关闭至托盘")
      .evaluate((e) => e.getBoundingClientRect().width),
    46,
  );
  assert.equal(
    await main
      .getByRole("heading", { name: "监控面板" })
      .evaluate((e) => getComputedStyle(e).letterSpacing),
    "-0.28px",
  );
  await strip.locator(".agent-button.running b").waitFor();
  assert.equal(await strip.locator(".agent-button.running b").innerText(), "2");
  await strip.locator('[aria-label^="Codex ·"]').hover();
  await strip.locator(".hover-card .task").first().waitFor();
  assert.equal(await strip.locator(".hover-card .task").count(), 2);
  await verifyStrip(strip);
  await strip.getByRole("button", { name: "打开会话 并发任务 A" }).click();
  assert(calls.some((c) => c.method === "open_session" && c.params.id === "a"));
  await main.getByRole("button", { name: "设置", exact: true }).click();
  await main.bringToFront();
  await main.getByRole("button", { name: "重播启动动画" }).click();
  await intro.locator(".launch-emblem").waitFor();
  const duration = await main.evaluate(
    () =>
      new Promise((resolve) => {
        const overlay = document.querySelector(".launch-intro");
        const started = performance.now();
        const observer = new MutationObserver(() => {
          if (overlay.isConnected) return;
          observer.disconnect();
          resolve(performance.now() - started);
        });
        observer.observe(document.getElementById("root"), {
          childList: true,
          subtree: true,
        });
      }),
  );
  assert.ok(
    duration > 1740 && duration <= 2050,
    "Visible replay duration was " + duration,
  );
  await main.getByRole("button", { name: "重播启动动画" }).click();
  await intro.locator(".launch-star").first().waitFor({ state: "attached" });
  await intro.click({ position: { x: 35, y: 35 } });
  await intro.waitFor({ state: "hidden", timeout: 800 });
  for (let mask = 0; mask < 16; mask++) {
    const expected = names.filter((_, i) => !!(mask & (1 << i)));
    for (let i = 0; i < 4; i++)
      await main
        .getByLabel(names[i] + " 悬浮条图标", { exact: true })
        .setChecked(expected.includes(names[i]));
    await strip.waitForFunction(
      (n) => document.querySelectorAll(".agent-button").length === n,
      expected.length,
    );
    assert.deepEqual(
      await strip
        .locator(".agent-button")
        .evaluateAll((rows) => rows.map((b) => b.ariaLabel.split(" · ")[0])),
      expected,
    );
    if (!mask)
      assert.equal(await main.getByText("未选择显示的 Agent").count(), 1);
    else
      assert.equal(
        await strip.locator(".bar").evaluate((e) => e.clientWidth + 2),
        20 + 40 * expected.length,
      );
  }
  assert(!calls.some((c) => c.method === "set_provider"));
  await main.getByLabel("Codex 后台监控", { exact: true }).click();
  await main.waitForFunction(
    () => !document.querySelector('input[aria-label="Codex 后台监控"]').checked,
  );
  assert(calls.some((c) => c.method === "set_provider" && c.params.wholeAgent));
  assert.equal(await strip.locator(".agent-button").count(), 4);
  await main.getByLabel("Codex 后台监控", { exact: true }).click();
  for (const [selector, choice, resolved] of [
    [".settings-group", "深色", "dark"],
    [".titlebar", "浅色", "light"],
    [".settings-group", "跟随系统", "light"],
  ]) {
    await main
      .locator(selector)
      .getByRole("button", { name: choice, exact: true })
      .click();
    for (const page of [main, strip, notice])
      await page.waitForFunction(
        (t) => document.documentElement.dataset.theme === t,
        resolved,
      );
  }
  for (const page of [main, strip, notice]) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === "dark",
    );
  }
  await main.getByLabel("Codex 悬浮条图标").uncheck();
  await main.reload();
  assert.equal(await intro.count(), 0);
  await main.getByRole("button", { name: "设置", exact: true }).click();
  assert.equal(await main.getByLabel("Codex 悬浮条图标").isChecked(), false);
  const at = new Date().toISOString();
  snapshot.sessions = snapshot.sessions.map((r) => ({
    ...r,
    state: "idle",
    liveFacts: { ...r.liveFacts, endedAt: at, outcome: "completed" },
  }));
  await notice.locator(".notice").waitFor({ timeout: 12000 });
  assert.equal(
    await notice.locator(".notice strong").innerText(),
    "并发任务 A",
  );
  assert.equal(
    await notice
      .locator(".notice small")
      .first()
      .evaluate((e) => getComputedStyle(e).fontVariantNumeric),
    "tabular-nums",
  );
  await notice.getByLabel("关闭通知").click();
  await notice.getByText("并发任务 B", { exact: true }).waitFor();
  await notice.getByLabel("关闭通知").click();
  assert.equal(await notice.locator(".notice").count(), 0);
  assert.equal(await strip.locator('[aria-label^="Codex ·"]').count(), 0);
  await main.keyboard.press("Control+2");
  await main.getByText("暂无新进展").waitFor();
  await main.getByRole("button", { name: "全部记录", exact: true }).click();
  await main.getByText("暂无协作记录").waitFor();
  assert.deepEqual(errors, []);
  const native = await browser.newContext({
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await native.addInitScript((data) => {
    localStorage.setItem("synapse.checkUpdatesAtStartup", "false");
    let callbackId = 0;
    globalThis.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback: () => ++callbackId,
      invoke: async (cmd, args) => {
        switch (cmd) {
          case "synapse_main_ready":
            await new Promise((r) => setTimeout(r, 230));
            return true;
          case "startup_mode":
            return { demo: true };
          case "window_activity":
            return { active: true };
          case "cached_snapshot":
            return { snapshot: data, error: null };
          case "desktop_preferences":
            return { revision: 0, values: { theme: "dark" } };
          case "client_launcher":
            return {};
          case "plugin:app|version":
            return "1.0.1";
          case "collaboration_settings":
            return { defaults: {}, installation: {} };
          case "collaboration_auto_open_session":
            if (typeof args.enabled === "boolean")
              localStorage.setItem("fixture.auto-open", String(args.enabled));
            return localStorage.getItem("fixture.auto-open") === "true";
          default:
            return null;
        }
      },
    };
  }, snapshot);
  const desktop = await native.newPage();
  await desktop.goto(url);
  const nativeIntro = desktop.getByRole("dialog", {
    name: "思脉星轨 · 四端汇流",
  });
  assert.equal(await nativeIntro.getAttribute("data-playing"), "false");
  await desktop.waitForFunction(
    () => document.querySelector(".launch-intro")?.dataset.playing === "true",
  );
  assert.equal(
    await nativeIntro.evaluate((e) => getComputedStyle(e).animationDuration),
    "0.35s",
  );
  await nativeIntro.waitFor({ state: "hidden", timeout: 850 });
  await desktop.getByRole("button", { name: "设置", exact: true }).click();
  const autoOpen = desktop.getByRole("checkbox", {
    name: "派发后自动打开执行会话",
  });
  assert.equal(await autoOpen.isChecked(), false);
  await autoOpen.check();
  await desktop.reload();
  await autoOpen.waitFor();
  await desktop.waitForFunction(
    () =>
      document.querySelector('input[aria-label="派发后自动打开执行会话"]')
        .checked,
  );
  assert.equal(await autoOpen.isChecked(), true);
  await autoOpen.uncheck();
  await desktop.reload();
  await autoOpen.waitFor();
  assert.equal(await autoOpen.isChecked(), false);
  await native.close();
  await verifyDesktop(browser, url, snapshot);
  console.log(
    "PASS · visible launch timing, Escape and click dismissal, About replay, reduced motion and persisted automatic session toggle",
  );
  console.log(
    "PASS · 16 combinations, persistent independent switches, task dedup, client navigation, notification queue, three-window themes, system change and tabular numbers",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
