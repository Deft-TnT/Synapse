import assert from "node:assert/strict";
import test from "node:test";
import { totals, usageBars, recommendedBar } from "../src/synapse/usage.ts";
test("usage is additive and cache reads are not counted as new input", () => {
  const u = {
    input: 75,
    cacheWrite: 25,
    output: 60,
    reasoning: 40,
    cacheRead: 400,
    total: 600,
  };
  assert.deepEqual(totals(u), { total: 600, fresh: 200, rate: 80 });
  assert.equal(totals({ ...u, total: 590 }), null);
  assert.equal(totals({ ...u, cacheRead: -1 }), null);
  assert.equal(totals(undefined), null);
  assert.equal(
    totals({ ...u, input: 0, cacheWrite: 0, cacheRead: 0, total: 100 })?.rate,
    null,
  );
});
test("usage chart keeps original turn numbers and counts a child exactly once", () => {
  const bars = {
    by: "prompt" as const,
    count: 2,
    own: { input: [5, 0], reasoning: [10, 0] },
    subagents: { cacheWrite: [3, 2], output: [2, 1] },
    compacted: [1],
  };
  const parsed = usageBars(bars, 83);
  assert.deepEqual(parsed[0], {
    label: "第 82 轮",
    incoming: 8,
    outgoing: 12,
    added: 20,
    sub: 5,
    compacted: false,
  });
  assert.ok(parsed[1].compacted);
  assert.equal(recommendedBar(parsed), 0);
  assert.equal(usageBars({ ...bars, by: "period" })[1].label, "最近一个时段");
  assert.deepEqual(usageBars({ ...bars, count: 100000 }), []);
  assert.deepEqual(usageBars(null), []);
});
