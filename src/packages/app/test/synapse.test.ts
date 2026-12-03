import assert from "node:assert/strict";
import test from "node:test";
import type { Session, Snapshot } from "@agent-hud/protocol";
import {
  agents,
  completionKey,
  completions,
  defaults,
  duration,
  key,
  preferences,
  readings,
  resetText,
  resolveTheme,
  shownAgents,
  status,
  tasks,
  unknown,
} from "../src/synapse/state.ts";

for (let mask = 0; mask < 16; mask++) {
  test("persisted floating bar selection " + mask, () => {
    const selection = agents
      .filter((_, i) => !!(mask & (1 << i)))
      .map((a) => a.id);
    const saved = new Map([
      [key + "visible", JSON.stringify([...selection].reverse())],
    ]);
    const p = preferences({ getItem: (k) => saved.get(k) ?? null });
    assert.deepEqual(
      shownAgents(p).map((a) => a.id),
      selection,
    );
    assert.deepEqual(shownAgents({ ...p, bar: false }), []);
    assert.equal(defaults.visible.length, 4);
  });
}
test("theme follows system only while selected", () => {
  assert.deepEqual(
    ["light", "dark", "system"].flatMap((theme) =>
      [false, true].map((dark) =>
        resolveTheme(theme as typeof defaults.theme, dark),
      ),
    ),
    ["light", "light", "dark", "dark", "light", "dark"],
  );
});
const at = "2026-12-01T12:05:00Z",
  start = "2026-12-01T12:00:00Z";
const row = (id: string, state: string, turn: string, end?: string) =>
  ({
    id,
    source: "codex",
    title: id,
    state,
    updatedAt: end ?? start,
    liveFacts: {
      turnStartedAt: start,
      turnId: turn,
      endedAt: end,
      outcome: end ? "completed" : null,
      observedAt: end ?? start,
    },
  }) as Session;
test("preserve concurrent sessions and turns, retire only the completed turn", () => {
  const s = {
    providers: [{ id: "codex", enabled: true, detected: true }],
    sessions: [
      row("a", "running", "1"),
      row("a", "running", "1"),
      row("b", "running", "3"),
      row("a", "idle", "1", at),
      row("a", "running", "2"),
    ],
  } as Snapshot;
  assert.deepEqual(
    tasks(s, "codex")
      .map((r) => r.liveFacts?.turnId)
      .sort(),
    ["2", "3"],
  );
  assert.equal(status(s, "codex")[0], "running");
});
test("coalesce a terminal event and session fact, retain simultaneous completions", () => {
  const s = {
    sessions: [row("a", "idle", "1", at), row("b", "idle", "2", at)],
    islandEvents: {
      items: [
        {
          kind: "completion",
          source: "codex",
          sessionId: "a",
          turnId: "1",
          at,
        },
      ],
    },
  } as Snapshot;
  assert.equal(new Set(completions(s).map(completionKey)).size, 2);
});
test("missing readings, elapsed time and detection stay unknown", () => {
  assert.equal(duration(undefined, at), unknown);
  assert.equal(duration(at, start), unknown);
  assert.equal(duration(start, at), "5分 00秒");
  assert.deepEqual(readings(null, "deepseek").quotas, []);
  assert.equal(status(null, "claude")[1], unknown);
  assert.deepEqual(preferences({ getItem: () => "{invalid" }), defaults);
});
test("only the active account's newest valid periodic quotas appear on both surfaces", () => {
  const q = (
    accountId: string,
    seconds: number,
    usedPercent: number | null,
    observedAt: string,
  ) => ({
    id: accountId + seconds,
    vendor: "OpenAI",
    accountId,
    windowDurationSeconds: seconds,
    usedPercent,
    observedAt,
  });
  const a = {
    source: "codex_app_server",
    id: "active",
    provider: "codex",
    checkedAt: "2026-12-03",
    label: "current@example.test",
  };
  const s = {
    accounts: [
      { ...a, id: "old", source: "codex_session", checkedAt: "2026-12-04" },
      a,
    ],
    billing: [],
    quotas: [
      q("old", 18000, 99, "2026-12-03"),
      q("active", 18000, 12, "2026-12-01"),
      q("active", 18000, 24, "2026-12-02"),
      q("active", 18000, null, "2026-12-03"),
      q("active", 604800, 36, "2026-12-03"),
      q("active", 86400, 40, "2026-12-03"),
    ],
  } as unknown as Snapshot;
  assert.deepEqual(
    readings(s, "codex").quotas.map((q) => q.usedPercent),
    [24, 36],
  );
  assert.deepEqual(
    readings(s, "codex").accounts.map((a) => a.label),
    ["current@example.test"],
  );
  s.quotas = s.quotas.filter((q) => q.windowDurationSeconds !== 18000);
  assert.deepEqual(
    readings(s, "codex").quotas.map((q) => q.name),
    ["周额度"],
  );
  const quota = {
    ...s.quotas[0],
    source: "codex_session" as const,
    resetAt: "2026-12-03T10:00:00Z",
  };
  assert.notEqual(
    resetText(quota, Date.parse(quota.resetAt) - 2000),
    resetText(quota, Date.parse(quota.resetAt) - 1000),
  );
  assert.match(resetText(quota, Date.parse(quota.resetAt)), /下次对话/);
});
