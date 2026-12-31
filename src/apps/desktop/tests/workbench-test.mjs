import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const snap = async (page, name) => {
  if (process.env.SYNAPSE_QA_OUTPUT) {
    if (name.startsWith("strip-"))
      await page.screenshot({
        path: join(process.env.SYNAPSE_QA_OUTPUT, name + ".png"),
        clip: { x: 0, y: 0, width: 352, height: 330 },
        omitBackground: true,
      });
    else
      await page.screenshot({
        path: join(process.env.SYNAPSE_QA_OUTPUT, name + ".png"),
      });
  }
};
export async function verifyWorkbench(page) {
  const actions = () => page.evaluate(() => window.actions || []);
  await button(page, "离开后").waitFor();
  await page.getByText("有 3 件事等你处理").waitFor();
  await snap(page, "away");
  await page.locator(".work-item").filter({ hasText: "第二轮" }).click();
  await button(page, "回查已有结果").click();
  await page.getByText(/已在本机找回/).waitFor();
  assert.deepEqual(
    (await actions()).map((v) => v.action),
    ["receipt"],
  );
  await button(page, "标为已读").click();
  assert.equal(await page.locator(".work-item").count(), 2);
  await button(page, "按项目").click();
  await page.getByLabel("搜索本机任务").fill("离线");
  assert.equal(await page.locator(".work-item").count(), 1);
  await snap(page, "by-project");
  await button(page, "选择处理方式").click();
  await page.getByLabel("问题或关键词").fill("测试");
  assert.equal((await actions()).length, 1);
  const prompt = page.getByLabel("问题或关键词");
  await page.locator(".pick-route button").nth(2).click();
  await prompt.fill("只读分析");
  await button(page, "检查环境").click();
  const sendBoth = button(page, "发送两端");
  await page.getByLabel("轻量模型 2").waitFor();
  assert.equal(await sendBoth.isEnabled(), false);
  await page.getByLabel(/确认分别调用/).check();
  assert.equal(await sendBoth.isEnabled(), true);
  await snap(page, "choose-route");
  await page.locator(".pick-route button").nth(1).click();
  await button(page, "检查环境").click();
  await page.getByLabel("轻量模型 1").waitFor();
  await prompt.fill("api_key=blocked_example");
  assert.equal(await button(page, "发送一次").isEnabled(), false);
  await prompt.fill("只读分析");
  await button(page, "发送一次").click();
  const sent = (await actions()).filter((v) => v.action === "start");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].input.clients, [
    { id: "codex", model: "test-light", effort: "low" },
  ]);
  assert.equal(sent[0].input.dual, false);
  await button(page, "用量").click();
  await page.getByLabel("每日用量提醒").selectOption("10000");
  await page.getByText("11,030", { exact: false }).first().waitFor();
  await snap(page, "tokens");
  await button(page, "选择处理方式").click();
  await page.locator(".pick-route button").nth(1).click();
  await page.getByLabel("问题或关键词").fill("再次提问");
  await button(page, "检查环境").click();
  await page.getByLabel(/超过提醒值/).waitFor();
  assert.equal(await button(page, "发送一次").isEnabled(), false);
  await button(page, "关闭处理方式").click();
  assert.equal((await actions()).filter((v) => v.action === "start").length, 1);
  console.log(
    "PASS · unread events, local receipt lookup, no fallback calls, explicit dual selection, direct low mode, usage warning",
  );
}
export async function verifyStrip(page) {
  await page.bringToFront();
  const card = page.locator(".hover-card");
  const codex = page.locator('[aria-label^="Codex ·"]');
  const before = await codex.boundingBox();
  await page.mouse.move(before.x + 9, before.y + before.height + 9);
  await page.mouse.move(46, 68);
  await page.waitForTimeout(275);
  assert.equal(await card.count(), 1);
  await snap(page, "strip-codex");
  await page.evaluate(() => {
    const start = performance.now();
    const bar = document.querySelector(".bar");
    window.samples = [];
    function measure(at) {
      const node = document.querySelector(".hover-card");
      if (!node) return;
      const r = bar.getBoundingClientRect(),
        css = getComputedStyle(node);
      window.samples.push({
        at: Math.round(at - start),
        x: r.x,
        y: r.y,
        h: node.offsetHeight,
        opacity: Number(css.opacity),
      });
      if (at - start < 550) requestAnimationFrame(measure);
    }
    requestAnimationFrame(measure);
  });
  await page.locator('[aria-label^="Antigravity ·"]').hover();
  await card.getByText("Antigravity", { exact: true }).waitFor();
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector(".peek-body")).opacity === "1",
  );
  await page.waitForTimeout(200);
  const frames = await page.evaluate(() => window.samples);
  assert.ok(
    frames.length > 0 &&
      frames.every(
        ({ x, y, opacity }) =>
          x === frames[0].x && y === frames[0].y && opacity > 0.99,
      ),
  );
  if (process.env.SYNAPSE_QA_OUTPUT)
    await writeFile(
      join(process.env.SYNAPSE_QA_OUTPUT, "strip-animation.json"),
      JSON.stringify(frames),
    );
  await snap(page, "strip-agy");
  await codex.hover();
  await card.getByText("Codex", { exact: true }).waitFor();
  assert.deepEqual(await codex.boundingBox(), before);
  // The cursor remains still when a native collapse under it synthesizes
  // another pointerover. A deliberate move within the same icon opens it again.
  await codex.evaluate((el) => {
    const over = () =>
      el.dispatchEvent(
        new PointerEvent("pointerover", {
          bubbles: true,
          screenX: 690,
          screenY: 380,
        }),
      );
    over();
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    over();
  });
  await page.waitForTimeout(230);
  assert.equal(await card.count(), 0);
  await codex.evaluate((el) =>
    el.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        screenX: 695,
        screenY: 380,
      }),
    ),
  );
  await card.getByText("Codex", { exact: true }).waitFor();
  await page.mouse.move(580, 580);
  await card.waitFor({ state: "detached" });
  // Both pointer events in a single event-loop turn: CI can suspend a
  // background WebView for a second between two automation commands.
  await codex.evaluate((el) => {
    const target = document.body;
    el.dispatchEvent(
      new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }),
    );
    el.dispatchEvent(
      new PointerEvent("pointerout", { bubbles: true, relatedTarget: target }),
    );
  });
  await page.waitForTimeout(200);
  assert.equal(await card.count(), 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await codex.hover();
  await card.waitFor();
  assert.equal(
    await card.evaluate((n) => getComputedStyle(n).transitionDuration),
    "0s",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await card.getByText("Codex", { exact: true }).waitFor();
  console.log(
    "PASS · strip bridge, stable anchor, Escape over a stationary pointer, client switch and delayed close",
  );
}
