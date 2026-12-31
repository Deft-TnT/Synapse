import type { Session, SessionTurnBars } from "@agent-hud/protocol";

export type Counters = Pick<
  Session,
  "usage" | "turnCount" | "turnBars" | "contextFill" | "contextTokens"
>;
export const count = (n?: number | null) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
export function totals(u: Session["usage"]) {
  if (
    !u ||
    ![u.input, u.output, u.reasoning, u.cacheRead, u.cacheWrite, u.total].every(
      (n) => count(n) != null,
    )
  )
    return null;
  const sent = u.input + u.cacheWrite;
  const answer = u.output + u.reasoning;
  const prompt = sent + u.cacheRead;
  if (!u.total || prompt + answer !== u.total) return null;
  return {
    total: u.total,
    fresh: sent + answer,
    rate: prompt > 0 ? Math.round((100 * u.cacheRead) / prompt) : null,
  };
}

// The ledger already contains the agent's own series and the separate
// contribution from its children. Cache reads are absent from new tokens.
export function usageBars(
  rows?: SessionTurnBars | null,
  turns?: number | null,
) {
  if (!rows || !count(rows.count) || rows.count > 64) return [];
  const periods = rows.by === "period";
  const offset = periods
    ? 0
    : Math.max(0, (count(turns) ?? rows.count) - rows.count);
  return Array.from({ length: rows.count }, (_, i) => {
    const part = (s: SessionTurnBars["own"]) => {
      const inputs =
        (count(s?.cacheWrite?.[i]) ?? 0) + (count(s?.input?.[i]) ?? 0);
      const outputs =
        (count(s?.reasoning?.[i]) ?? 0) + (count(s?.output?.[i]) ?? 0);
      return { inputs, outputs };
    };
    const own = part(rows.own),
      child = part(rows.subagents);
    const incoming = own.inputs + child.inputs,
      outgoing = own.outputs + child.outputs;
    return {
      label: periods
        ? i === rows.count - 1
          ? "最近一个时段"
          : "时段 " + (i + 1)
        : "第 " + (offset + i + 1) + " 轮",
      incoming,
      outgoing,
      added: incoming + outgoing,
      sub: child.inputs + child.outputs,
      compacted: rows.compacted?.includes(i) === true,
    };
  });
}
export function recommendedBar(bars: ReturnType<typeof usageBars>) {
  return bars.reduce(
    (best, item, i) => (item.added >= bars[best].added ? i : best),
    0,
  );
}
