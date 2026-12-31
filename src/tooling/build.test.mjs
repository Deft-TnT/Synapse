import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan } from "./build.mjs";
test("Windows pnpm entry paths containing spaces remain one argument without a shell", () => {
  const options = {
    component: "desktop",
    platform: "windows",
    bundle: true,
    debug: false,
  };
  for (const file of ["pnpm.cjs", "pnpm.mjs", "pnpm.exe"]) {
    const entry = "F:\\Build Tools\\bin\\" + file;
    const item = buildPlan(options, { npm_execpath: entry }, "win32")
      .commands[0];
    assert.equal(item.shell, false);
    const args = ["--filter", "@agent-hud/desktop", "exec", "tauri", "build"];
    assert.deepEqual(
      [item.command, ...item.args],
      file.endsWith("exe")
        ? [entry, ...args]
        : [process.execPath, entry, ...args],
    );
  }
});
