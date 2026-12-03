import assert from "node:assert/strict";
import test from "node:test";
import { UpdateController, type Release } from "../src/synapse/update-state.ts";
import {
  monitoredAgents,
  shownAgents,
  defaults,
} from "../src/synapse/state.ts";
import type { Snapshot } from "@agent-hud/protocol";
test("monitor grid and client filter follow enabled providers independently of strip icons", () => {
  const s = {
    providers: [
      { id: "codex", enabled: true },
      { id: "claude", enabled: false },
    ],
  } as Snapshot;
  const shown = () => monitoredAgents(s).map((a) => a.id);
  assert.deepEqual(shown(), ["codex"]);
  assert.deepEqual(shownAgents({ ...defaults, visible: [] }), []);
  s.providers[0].enabled = false;
  assert.deepEqual(shown(), []);
  s.providers[1].enabled = true;
  assert.deepEqual(shown(), ["claude"]);
});
for (const status of [
  "unconfigured",
  "current",
  "available",
  "network",
] as const) {
  test("update check " + status, async () => {
    const c = new UpdateController();
    const transitions: string[] = [];
    c.subscribe(() => transitions.push(c.snapshot().status));
    await c.check(async () => {
      if (status === "network") throw Error("无法连接更新源");
      return (
        status === "available"
          ? {
              status,
              version: "1.0.0",
              notes: "notes",
              page: "https://github.com/example/app/releases",
            }
          : { status }
      ) as Release;
    });
    assert.deepEqual(transitions, [
      "checking",
      status === "network" ? "error" : status,
    ]);
    if (status === "available") {
      await c.install(async (version, progress) => {
        assert.equal(version, "1.0.0");
        progress(10, 20);
        assert.deepEqual(c.snapshot(), {
          status: "downloading",
          received: 10,
          total: 20,
        });
        throw Error("签名校验失败");
      });
      assert.deepEqual(c.snapshot(), {
        status: "error",
        message: "签名校验失败",
      });
    }
  });
}
