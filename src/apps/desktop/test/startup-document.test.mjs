import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("the document identifies its surface before page modules load", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(
    inline,
    "the document must identify its surface before page modules",
  );
  for (const [search, surface] of [
    ["", "main"],
    ["?surface=strip", "strip"],
    ["?surface=notice", "notice"],
  ]) {
    const root = { dataset: {} };
    runInNewContext(inline, {
      document: { documentElement: root },
      location: { search },
      URLSearchParams,
      matchMedia: () => ({ matches: true }),
    });
    assert.equal(root.dataset.startupSurface, surface);
    assert.equal(root.dataset.theme, "dark");
  }
});

test("saved theme is applied before the stylesheet and releases its canvas in auxiliary windows", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const head = html.match(/<head>([\s\S]*?)<\/head>/)[1];
  const inline = head.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.match(
    head,
    /data-startup-surface="main".*background: var\(--early-canvas\)/,
  );
  for (const [preference, expected] of [
    ["dark", "dark"],
    ["light", "light"],
    ["system", "light"],
  ]) {
    const root = { dataset: {} };
    runInNewContext(inline, {
      document: { documentElement: root },
      location: { search: "?surface=notice" },
      URLSearchParams,
      localStorage: { getItem: () => JSON.stringify(preference) },
      matchMedia: () => ({ matches: false }),
    });
    assert.equal(root.dataset.theme, expected);
  }
});

test("auxiliary WebViews are configured for lazy creation and main starts hidden", () => {
  const config = JSON.parse(
    readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url)),
  );
  for (const label of ["main", "strip", "notice"]) {
    const window = config.app.windows.find((config) => config.label === label);
    assert.equal(window.visible, false);
    if (label !== "main") {
      assert.equal(window.create, false);
      assert.equal(window.focusable, false);
    }
  }
});
