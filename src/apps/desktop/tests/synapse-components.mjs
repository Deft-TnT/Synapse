import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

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
  });
  const ctx = await browser.newContext({
    colorScheme: "light",
    viewport: { width: 1080, height: 720 },
  });
  ctx.setDefaultTimeout(12000);
  const url = "http://127.0.0.1:" + server.address().port;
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
  await main.locator(".task").first().waitFor();
  assert.equal(await main.locator(".task").count(), 2);
  await main.getByText("5 小时额度", { exact: true }).waitFor();
  await main.getByText("每周额度", { exact: true }).waitFor();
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
  await strip.getByRole("button", { name: "打开会话 并发任务 A" }).click();
  assert(calls.some((c) => c.method === "open_session" && c.params.id === "a"));
  await main.getByRole("button", { name: "设置", exact: true }).click();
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
  await main.getByText("暂无协作记录").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS · 16 combinations, persistent independent switches, task dedup, client navigation, notification queue, three-window themes, system change and tabular numbers",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
