import type { Quota } from "@agent-hud/protocol";
export type Pool = "gemini" | "3p";
export type Reading = {
  observedAt: string;
  buckets: {
    id: string;
    pool: Pool;
    seconds: number;
    remaining: number;
    resetAt: string | null;
  }[];
};
export function preferAgyUsage(
  manual: Reading | null,
  live: Quota[],
  checked?: string | null,
) {
  if (!manual?.buckets?.length) return false;
  const latest = Math.max(
    Date.parse(checked ?? "") || 0,
    ...live.map((q) => Date.parse(q.observedAt ?? "") || 0),
  );
  return Date.parse(manual.observedAt) > latest;
}
export function manualQuotas(manual: Reading, pool: Pool): Quota[] {
  return manual.buckets
    .filter((b) => b.pool === pool)
    .sort((a, b) => a.seconds - b.seconds)
    .map((b) => ({
      id: b.id,
      vendor: "antigravity",
      account: null,
      observedAt: manual.observedAt,
      name: b.seconds === 18000 ? "5 小时额度" : "每周额度",
      windowDurationSeconds: b.seconds,
      usedPercent: 100 - b.remaining,
      resetAt: b.resetAt,
      status: "normal",
    }));
}
