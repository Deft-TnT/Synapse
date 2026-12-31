import type { Data } from "./native-clients.ts";

// Client input includes cache reads. Reasoning is already a subset of output.
export function counted(input: unknown, output: unknown, cached?: unknown) {
  if (
    typeof input !== "number" ||
    typeof output !== "number" ||
    ![input, output, input + output].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    input + output === 0
  )
    return;
  if (
    cached != null &&
    (typeof cached !== "number" ||
      !Number.isSafeInteger(cached) ||
      cached < 0 ||
      cached > input)
  )
    return;
  return { input, output, ...(typeof cached === "number" ? { cached } : {}) };
}
export function agyResult(result: Data, session: string) {
  if (
    !session ||
    result?.conversation_id !== session ||
    result.status !== "SUCCESS" ||
    typeof result.response !== "string" ||
    !result.response.trim()
  )
    return;
  const u = result.usage;
  return {
    work: result.response,
    session_id: session,
    usage: counted(u?.input_tokens, u?.output_tokens, u?.cache_read_tokens),
  };
}

// Never charge prior turns or an unrelated chat. Only subtract cumulative
// counters from the same rollout. With no trustworthy baseline, omit usage.
export function codexMeter(turn: string, resumed = false) {
  let observed: string | undefined,
    unknownBase = false,
    measured = false;
  let running: Data | undefined, base: Data | undefined, end: Data | undefined;
  const seen = new Set<string>();
  return {
    read(row: Data) {
      const p = row?.payload;
      if (!p) return;
      if (
        row.type === "turn_context" ||
        (row.type === "event_msg" && p.type === "task_started")
      ) {
        if (!p.turn_id || observed === p.turn_id) return;
        if (
          p.turn_id === turn &&
          ((observed && !measured) || (resumed && !running))
        )
          unknownBase = true;
        measured = false;
        if (p.turn_id === turn) {
          if (seen.has(turn)) unknownBase = true;
          base = running;
        }
        observed = p.turn_id;
        seen.add(p.turn_id);
      }
      if (row.type !== "event_msg" || p.type !== "token_count") return;
      if (p.turn_id && p.turn_id !== observed) return;
      const t = p.info?.total_token_usage;
      if (t) {
        running = t;
        measured = true;
        if (observed === turn) end = t;
      }
    },
    usage() {
      if (!turn || unknownBase || !end) return;
      const delta = (key: string) => end?.[key] - (base ? base[key] : 0);
      return counted(
        delta("input_tokens"),
        delta("output_tokens"),
        end.cached_input_tokens == null
          ? undefined
          : delta("cached_input_tokens"),
      );
    },
  };
}

// Only a final answer from the exact native turn can close a workbench job.
// Stream deltas, intermediate commentary and other threads stay in the client.
export function codexAnswer() {
  const messages = new Map<string, string>();
  const meters = new Map<string, ReturnType<typeof counted>>();
  return {
    observe(m: Data) {
      const p = m.params;
      if (!p?.turnId || !p.threadId) return;
      const key = p.threadId + "/" + p.turnId;
      if (
        m.method === "item/completed" &&
        p.item?.type === "agentMessage" &&
        (!p.item.phase || p.item.phase === "final_answer") &&
        typeof p.item.text === "string"
      )
        messages.set(key, p.item.text);
      if (m.method === "thread/tokenUsage/updated") {
        const u = p.tokenUsage?.total;
        meters.set(
          key,
          counted(u?.inputTokens, u?.outputTokens, u?.cachedInputTokens),
        );
      }
    },
    read(threadId: string, turnId: string, newThread: boolean) {
      const k = threadId + "/" + turnId;
      return {
        session_id: threadId,
        turn_id: turnId,
        work: messages.get(k),
        usage: newThread ? meters.get(k) : undefined,
      };
    },
  };
}
