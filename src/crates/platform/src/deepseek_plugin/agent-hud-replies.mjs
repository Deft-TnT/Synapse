// Only a desktop read-only question gets a ticket. The client request ID is
// passed outside the prompt and linked to exactly one native session and turn.
// No transcript scan, tool outputs or reasoning blocks enter the reply.
function harnessReplies({ ctx, now, read, write, folder, quietly, fs, path }) {
  const waiting = new Map();
  const clock = () => {
    for (const [id, r] of waiting) if (now() >= r.until) waiting.delete(id);
  };
  const ticket = (id) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) return;
    const t = read(folder("direct", id + ".json"));
    if (t?.id !== id) return;
    if (!Number.isFinite(t.until) || now() >= t.until) throw new Error("直问已过期，未发送。");
    return t;
  };
  const begin = (t, session, selected, actual) => {
    if (!t) return;
    const target = harnessFolder(fs, path, t.project);
    if (!target || target !== harnessFolder(fs, path, actual)
        || !selected?.reasoningEffort || (t.session && t.session !== session))
      throw new Error("原会话、目录或模型未核实，已停止直问。");
    if (waiting.has(session)) throw new Error("原会话还有问题在处理。");
    waiting.set(session, { id:t.id, session, project:target, selected, until:t.until,
      input:0, output:0, cached:0, seen:0, complete:true, cacheKnown:true, steps:new Set() });
  };
  const close = (r, result) => {
    waiting.delete(r.session);
    if (now() >= r.until || !ticket(r.id)) return;
    write(folder("direct", r.id + ".reply.json"), {
      task_id:r.id, session_id:r.session, project:r.project, ...result,
    });
  };
  const stop = (r, state = "PAUSED") => close(r, { event:"stopped", state });
  ctx.on("agent/inbox/claimed", ({agent, message, turn}) => quietly(() => {
    const r = waiting.get(agent?.id);
    if (!r || agent.parent || message?.source?.kind !== "user") return;
    if (r.turn !== undefined && turn === r.turn && message.source.rpcId !== r.id)
      return stop(r);
    if (message.source.rpcId !== r.id || !Number.isSafeInteger(turn) || turn < 0) return;
    if (r.turn !== undefined && r.turn !== turn) return stop(r);
    r.turn = turn;
  }));
  ctx.on("session/event", (session, event) => {
    if (!waiting.size) return;
    quietly(() => {
      const r = waiting.get(session?.id);
      if (!r || r.turn === undefined) return;
      const d = event?.data;
      if (event?.type === "request/header") {
        r.config = d?.header?.config;
        return;
      }
      if (!d || d.turn !== r.turn) return;
      if (event.type === "assistant/attempt") r.complete = false;
      if (event.type === "assistant/message") {
        if (Number.isSafeInteger(d.step)) {
          if (r.steps.has(d.step)) return;
          r.steps.add(d.step);
        }
        const msg = d.message;
        const parts = msg?.content;
        r.answer = undefined;
        if (d.interrupted || !Array.isArray(parts)) return stop(r);
        const source = msg.source;
        r.model = source?.provider && source?.model
          ? source.provider + "/" + source.model : undefined;
        if (!parts.some(b => b.type === "tool-call"))
          r.answer = parts.filter(b => b.type === "text" && typeof b.text === "string")
            .map(b => b.text).join("\n").trim();
        const u = d.usage;
        const count = n => Number.isSafeInteger(n) && n >= 0;
        // DSH TokenUsage keeps these three input counters disjoint. A cache
        // hit can be much larger than the uncached input for this step.
        if (count(u?.inputTokens) && count(u?.outputTokens)
            && count(u.cacheReadTokens ?? 0) && count(u.cacheWriteTokens ?? 0)) {
          const input = u.inputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
          if (u.totalTokens != null && u.totalTokens !== input + u.outputTokens)
            r.complete = false;
          r.seen++;
          r.input += input;
          r.output += u.outputTokens;
          if (count(u.cacheReadTokens)) r.cached += u.cacheReadTokens;
          else r.cacheKnown = false;
        } else r.complete = false;
      }
      if (event.type !== "turn/end") return;
      if (d.reason?.kind !== "completed" || !r.answer
          || harnessFolder(fs, path, session.header?.cwd) !== r.project)
        return stop(r, d.reason?.kind === "error" ? "FAILED" : "PAUSED");
      const turn_id = String(r.turn);
      const usage = r.complete && r.seen ? { input:r.input, output:r.output,
        ...(r.cacheKnown ? {cached:r.cached} : {}) } : undefined;
      const effort = r.config?.reasoningEffort ?? r.selected.reasoningEffort;
      close(r, { event:"result", turn_id, work:r.answer.slice(0,65536), truncated:r.answer.length > 65536,
        evidence:{source:"DSH session/event", session_id:r.session, turn_id,
          model:r.model, effort, usage} });
    });
  });
  ctx.on("agent/disposed", ({agent}) => quietly(() => {
    const r = waiting.get(agent?.id);
    if (r) stop(r);
  }));
  return { ticket, begin, clock, cancel(id, session) {
    if (waiting.get(session)?.id === id) waiting.delete(session);
  } };
}
