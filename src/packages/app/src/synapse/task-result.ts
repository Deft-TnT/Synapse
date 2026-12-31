import { summary } from "./privacy.ts";
import { duration } from "./state.ts";

function data(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function plain(value: unknown) {
  return typeof value === "string" ? summary(value.trim()) : "";
}

// Never infer success from task completion. An executor can finish with
// skipped checks, outstanding issues, or an audit that requires revision.
export function taskResult(report: unknown, audit: unknown) {
  const r = data(report),
    a = data(audit);
  const work = plain(typeof report === "string" ? report : r.work);
  const flags: { label: string; detail: string }[] = [];
  for (const [label, values] of [
    ["审计意见", a.findings],
    ["风险", r.risks],
    ["问题", r.issues],
    ["偏差", r.deviations],
  ] as const) {
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      const detail = plain(value);
      if (detail) flags.push({ label, detail });
    }
  }
  const tests = Array.isArray(r.tests) ? r.tests : [];
  let passed = 0;
  for (const test of tests) {
    const { outcome, command, details } = data(test);
    if (outcome === "passed") {
      passed++;
      continue;
    }
    const label =
      outcome === "failed"
        ? "测试失败"
        : outcome === "skipped"
          ? "测试跳过"
          : "测试结果未知";
    flags.push({
      label,
      detail:
        [plain(command), plain(details)].filter(Boolean).join(" · ") ||
        "未提供说明",
    });
  }
  return {
    work,
    flags,
    tests: tests.length ? "测试通过 " + passed + "/" + tests.length : "",
    audit:
      a.passed === true ? "审计通过" : a.passed === false ? "审计未通过" : "",
  };
}

export function taskElapsed(start?: number | null, finish?: number | null) {
  if (
    typeof start !== "number" ||
    typeof finish !== "number" ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(finish) ||
    start <= 0 ||
    finish < start ||
    finish > 8.64e15
  )
    return "";
  const ms = finish - start;
  if (ms < 1000) return "不足 1 秒";
  if (ms < 60000) return Math.floor(ms / 1000) + " 秒";
  return duration(
    new Date(start).toISOString(),
    new Date(finish).toISOString(),
  );
}

export function reportJson(value: unknown) {
  return JSON.stringify(
    value,
    (key, v) => {
      if (
        /(?:token|api[_-]?key|password|authorization|client[_-]?secret|csrf|credential)$/i.test(
          key,
        )
      )
        return "[REDACTED]";
      return typeof v === "string" ? summary(v) : v;
    },
    2,
  );
}
