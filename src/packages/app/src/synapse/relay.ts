import { summary } from "./privacy.ts";
export type Relay = {
  source: "antigravity" | "codex";
  session: string;
  path: string;
  previous?: string;
  visible?: boolean;
};

export type Catalog = {
  explicitIds?: boolean;
  unavailable?: boolean;
  models: { id: string; efforts?: string[] }[];
  default?: string;
  cliEfforts?: string[];
  notice?: string;
  projectCheck?: string;
};
export function lowest(efforts: string[] = []) {
  return [
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ].find((e) => efforts.includes(e));
}
export function lowestChoice(catalog: Catalog, id?: string) {
  const row = catalog.models.find((m) => m.id === (id || catalog.default));
  if (!row) return;
  const effort = lowest(row.efforts);
  if (!effort) return;
  const base = row.id.endsWith("-" + effort)
    ? row.id.slice(0, -(effort.length + 1))
    : null;
  if (base) {
    const matching = catalog.models.filter(
      (m) => m.efforts?.length === 1 && m.id === base + "-" + m.efforts[0],
    );
    const lowestEffort = lowest(matching.flatMap((m) => m.efforts ?? []));
    if (lowestEffort)
      return { model: base + "-" + lowestEffort, effort: lowestEffort };
  }
  return { model: row.id, effort };
}
export function lightModels(catalog: Catalog) {
  return catalog.models
    .flatMap((row) => {
      const effort = lowest(row.efforts);
      return effort && ["none", "minimal", "low"].includes(effort)
        ? [{ model: row.id, effort }]
        : [];
    })
    .sort(
      (a, b) =>
        Number(b.model === catalog.default) -
        Number(a.model === catalog.default),
    );
}
export const pair = (source: Relay["source"]) =>
  source === "antigravity" ? "codex" : "antigravity";
export const isPair = (source: string): source is Relay["source"] =>
  source === "codex" || source === "antigravity";
export function localFolder(path?: string | null): path is string {
  if (
    !path ||
    path !== path.trim() ||
    summary(path) !== path ||
    /[\u0000-\u001f<>|"*?]/.test(path)
  )
    return false;
  return (
    /^[A-Za-z]:[\\/][^\\/]/.test(path) &&
    !path.slice(2).includes(":") &&
    !path.split(/[\\/]/).some((segment) => segment === ".." || segment === ".")
  );
}

export function relayText(
  relay: Relay,
  note: string,
  message: string,
  choice?: { model: string; effort: string },
) {
  const clean = note.trim();
  if (!localFolder(relay.path) || !clean || summary(clean) !== clean) return "";
  const args = {
    target: pair(relay.source),
    project_path: relay.path,
    wait_mode: "await",
    access: "read",
    review: false,
    message_id: message,
    ...(relay.visible ? { delivery: "visible" } : choice),
    ...(relay.previous ? { continue_task_id: relay.previous } : {}),
    task: "仅做只读分析，不修改项目。" + clean,
  };
  return (
    "请在当前项目调用 synapse.delegate_task，参数如下。若项目或模型不匹配请暂停，不要改用其他项目或模型。若返回 RUNNING，请继续调用 await_task_result 等待同一任务。重试沿用相同 message_id。\n" +
    (relay.visible
      ? "这是指定对话接收，使用该对话当前模型。返回 AWAITING_RECEIVER 时请把领取参数给我，并继续用 await_task_result 等待，勿再后台派发。\n"
      : "") +
    JSON.stringify(args, null, 2)
  );
}

export function chains(
  rows: {
    task_id: string;
    continued_from_task_id?: string;
    parent_task_id?: string;
  }[],
) {
  const links = new Map(
    rows.map((r) => [r.task_id, r.continued_from_task_id || r.parent_task_id]),
  );
  const roots = new Map<string, string>();
  for (const { task_id } of rows) {
    let id = task_id;
    const path = new Set<string>();
    while (links.get(id) && !path.has(id) && !roots.has(id)) {
      path.add(id);
      id = links.get(id)!;
    }
    const root = roots.get(id) ?? id;
    for (const p of path) roots.set(p, root);
    roots.set(task_id, root);
  }
  return roots;
}
