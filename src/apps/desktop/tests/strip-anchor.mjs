import assert from "node:assert/strict";
import { join } from "node:path";

// Exercise real Chromium layout while emulating only native work-area sizing.
// Rust geometry tests cover the corresponding physical monitor coordinates.
export async function verifyAnchor(browser, url, snapshot) {
  for (const above of [false, true]) {
    const ctx = await browser.newContext({
      colorScheme: above ? "dark" : "light",
      viewport: { width: 180, height: 48 },
      deviceScaleFactor: above ? 1.5 : 1,
    });
    try {
      const page = await ctx.newPage();
      page.setDefaultTimeout(9000);
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      const moves = [];
      const anchor = { x: above ? 1000 : 45, y: above ? 790 : 0 };
      const offset = above ? 164 : 0;
      let origin = { ...anchor };
      await page.exposeFunction("mockNativeResize", async (expand, h) => {
        const width = expand ? 344 : 180,
          height = expand ? 48 + h : 48;
        origin = {
          x: anchor.x - (expand ? offset : 0),
          y: anchor.y - (above ? height - 48 : 0),
        };
        moves.push({ width, height });
        await page.setViewportSize({ width, height });
      });
      await page.addInitScript(
        ({ snapshot, anchor, above, offset }) => {
          let serial = 0;
          const win = { label: "strip" };
          globalThis.isTauri = true;
          window.__TAURI_INTERNALS__ = {
            metadata: { currentWindow: win, currentWebview: win },
            transformCallback: () => ++serial,
            invoke: async (name, args) => {
              if (name === "desktop_preferences")
                return { revision: 1, values: { theme: "system", anchor } };
              if (name === "surface_layout") {
                await window.mockNativeResize(args.expanded, args.detailHeight);
                return {
                  anchor,
                  above,
                  expandedLeft: offset,
                  rowLeft: args.expanded ? offset : 0,
                };
              }
              if (name === "startup_mode") return { demo: true };
              if (name === "cached_snapshot") return { snapshot, error: null };
              if (name === "window_activity") return { active: true };
              if (name === "client_launcher") return {};
              return null;
            },
          };
        },
        { snapshot, anchor, above, offset },
      );
      await page.goto(url + "/?surface=strip");
      const card = page.locator(".hover-card");
      const agent = (name) => page.locator('[aria-label^="' + name + ' ·"]');
      const bar = page.locator(".bar");
      await bar.waitFor();
      await page.locator(".agent-button.running b").waitFor();
      const check = async () => {
        const b = await bar.boundingBox();
        assert.deepEqual(
          [
            Math.round(origin.x + b.x),
            Math.round(origin.y + b.y),
            b.width,
            b.height,
          ],
          [anchor.x, anchor.y, 180, 48],
        );
      };
      await check();
      await agent("Codex").focus();
      await page.waitForFunction(
        () => document.querySelector(".hover-card")?.dataset.show === "true",
      );
      await page.waitForTimeout(250);
      await check();
      const fits = () =>
        card.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.top >= 0 &&
            r.bottom <= innerHeight &&
            r.width <= innerWidth &&
            el.scrollWidth <= el.clientWidth
          );
        });
      assert.ok(await fits());
      if (above && process.env.SYNAPSE_QA_OUTPUT)
        await page.screenshot({
          path: join(process.env.SYNAPSE_QA_OUTPUT, "strip-dark-150.png"),
          omitBackground: true,
        });
      const n = moves.length;
      await agent("Antigravity").focus();
      await card.getByText("Antigravity", { exact: true }).waitFor();
      await page.waitForTimeout(360);
      await check();
      assert.ok(await fits());
      assert.ok(
        moves.length <= n + 1,
        "do not resize the native host per animation frame",
      );
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "detached" });
      await page.waitForFunction(
        () => innerWidth === 180 && innerHeight === 48,
      );
      await check();
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  }
  console.log(
    "PASS · Chromium top-left and bottom-right anchors, dark 150% DPI, one host resize, Escape",
  );
}
