import type { Data } from "./native-clients.ts";

export function handoffDefaults(asked: Data, saved: Data, previous: Data) {
  const explicit =
    asked.model && asked.model !== "default" ? asked.model : null;
  const model = explicit ?? saved.model ?? previous.model ?? null;
  const sameModel = model === (previous.model ?? null);
  const effort =
    asked.effort ??
    saved.effort ??
    (sameModel ? previous.effort : null) ??
    null;
  return { model, effort };
}
