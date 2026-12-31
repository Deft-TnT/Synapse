import { Zap } from "lucide-react";
import { lowestChoice, type Catalog } from "./relay";
export type Defaults = {
  model: string | null;
  effort: string | null;
  repair_limit: number;
};
const labels: Record<string, string> = {
  none: "关闭思考",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
  ultra: "超高",
};
export function ModelPicker({
  name,
  catalog,
  defaults,
  set,
  busy,
}: {
  name: string;
  catalog?: Catalog;
  defaults: Defaults;
  set: (v: Defaults) => void;
  busy: boolean;
}) {
  const options = catalog?.models ?? [];
  const selected = options.find(
    (m) => m.id === (defaults.model || catalog?.default),
  );
  const efforts = selected?.efforts ?? catalog?.cliEfforts ?? [];
  const min = catalog && lowestChoice(catalog, defaults.model || undefined);
  const change = (model: string) => {
    const levels = options.find(
      (m) => m.id === (model || catalog?.default),
    )?.efforts;
    set({
      ...defaults,
      model: model || null,
      effort: levels?.length === 1 ? levels[0] : null,
    });
  };
  const choose = (effort: string) =>
    set({ ...defaults, effort: effort || null });
  return (
    <div className="model-picker">
      <label>
        默认交接模型
        {options.length && !catalog?.explicitIds ? (
          <select
            disabled={busy}
            value={defaults.model ?? ""}
            onChange={(e) => change(e.target.value)}
            aria-label={name + " 默认模型"}
          >
            <option value="">
              沿用客户端设置{catalog?.default ? " · " + catalog.default : ""}
            </option>
            {defaults.model && !selected && (
              <option value={defaults.model}>
                {defaults.model}（当前目录未列出）
              </option>
            )}
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
          </select>
        ) : (
          <>
            <input
              disabled={busy}
              list={name + "-models"}
              aria-label={name + " 默认模型"}
              value={defaults.model ?? ""}
              placeholder="沿用客户端设置"
              onChange={(e) => change(e.target.value.trim())}
            />
            <datalist id={name + "-models"}>
              {options.map((m) => (
                <option key={m.id} value={m.id} />
              ))}
            </datalist>
          </>
        )}
      </label>
      <label>
        推理等级
        {efforts.length ? (
          <select
            disabled={busy}
            aria-label={name + " 推理等级"}
            value={defaults.effort ?? ""}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">沿用模型设置</option>
            {defaults.effort && !efforts.includes(defaults.effort) && (
              <option value={defaults.effort}>
                {defaults.effort}（未确认支持）
              </option>
            )}
            {efforts.map((e) => (
              <option key={e} value={e}>
                {labels[e] ? labels[e] + " · " + e : e}
              </option>
            ))}
          </select>
        ) : (
          <input
            disabled={
              busy || (!!catalog && !catalog.unavailable && !defaults.effort)
            }
            aria-label={name + " 推理等级"}
            value={defaults.effort ?? ""}
            placeholder="沿用模型设置"
            onChange={(e) => choose(e.target.value.trim())}
          />
        )}
      </label>
      {min && (
        <button
          disabled={
            busy ||
            (defaults.effort === min.effort && defaults.model === min.model)
          }
          onClick={() => set({ ...defaults, ...min })}
          title={min.model + " · " + min.effort}
        >
          <Zap size={14} />
          最低强度
        </button>
      )}
    </div>
  );
}
