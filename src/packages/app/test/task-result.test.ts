import test from "node:test";
import assert from "node:assert/strict";
import {
  taskResult,
  taskElapsed,
  reportJson,
} from "../src/synapse/task-result.ts";

test("a completed task can report failures, skipped checks and a failed audit", () => {
  const v = taskResult(
    {
      work: "  完成核对  ",
      tests: [
        { outcome: "passed" },
        { outcome: "skipped", command: "check" },
        { outcome: "failed", details: "失败说明" },
      ],
      issues: ["安装失败"],
      risks: ["需复核"],
      deviations: ["范围缩小"],
    },
    { passed: false, findings: ["待修订"] },
  );
  assert.equal(v.work, "完成核对");
  assert.equal(v.tests, "测试通过 1/3");
  assert.equal(v.audit, "审计未通过");
  assert.deepEqual(
    v.flags.map((f) => f.label),
    ["审计意见", "风险", "问题", "偏差", "测试跳过", "测试失败"],
  );
});
test("legacy, missing and malformed results never show fictitious test or audit success", () => {
  assert.deepEqual(taskResult(null, false), {
    work: "",
    tests: "",
    audit: "",
    flags: [],
  });
  assert.equal(taskResult("历史记录", null).work, "历史记录");
  const partial = taskResult(
    { work: 21, tests: [null], risks: [true, " "] },
    { passed: "false" },
  );
  assert.equal(partial.tests, "测试通过 0/1");
  assert.deepEqual(partial.flags, [
    { label: "测试结果未知", detail: "未提供说明" },
  ]);
  assert.equal(partial.audit, "");
});
test("task duration uses persisted timestamps, omitting invalid and unfinished intervals", () => {
  assert.equal(taskElapsed(32, 32), "不足 1 秒");
  assert.equal(taskElapsed(32, 4571), "4 秒");
  assert.equal(taskElapsed(1000, 86000), "1分 25秒");
  for (const finish of [null, 25, NaN, Infinity, 9e15])
    assert.equal(taskElapsed(31, finish), "");
});
test("copied conclusion, findings and report keep credentials redacted", () => {
  const report = {
    work: "Authorization: Bearer fixture",
    tests: [{ outcome: "failed", details: "api_key=fixture" }],
    nested: { accessToken: "fixture" },
  };
  const result = taskResult(report, { findings: ["password=fixture"] });
  assert.ok(!JSON.stringify(result).includes("fixture"));
  assert.ok(!reportJson(report).includes("fixture"));
  assert.equal(JSON.parse(reportJson(report)).nested.accessToken, "[REDACTED]");
});
