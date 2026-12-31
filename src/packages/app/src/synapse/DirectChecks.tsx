import { invoke } from "@tauri-apps/api/core";
import { summary } from "./privacy";
import { CheckCircle2 } from "lucide-react";
import { agentName } from "./session-desk";
import { Icon } from "./agent-icon";
import {
  audience,
  choices,
  type Inspection,
  type Target,
} from "./workbench-state";
export type Check = {
  id: Target;
  data?: Inspection;
  error?: string;
  selected?: number;
};
export async function checkTargets(
  targets: Target[],
  path: string,
  previous?: string,
): Promise<Check[]> {
  return Promise.all(
    targets.map(async (id) => {
      try {
        const data = await invoke<Inspection>("workbench_action", {
          action: "check",
          input: { project: path, target: id, previous },
        });
        if (!data?.catalog?.models?.length)
          return {
            id,
            error:
              data?.catalog?.notice || "模型目录不可用，请检查客户端登录状态。",
          };
        return { id, data };
      } catch (e) {
        return { id, error: summary(String(e)) };
      }
    }),
  );
}
export function Checks({
  checks,
  busy,
  select,
}: {
  checks: Check[];
  busy: boolean;
  select: (i: number, n: number) => void;
}) {
  if (!checks.length) return null;
  return (
    <div className="direct-checks">
      {checks.map((c, i) => {
        const data = c.data,
          options = data ? choices(c.id, data.catalog) : [];
        return (
          <section className="check-line" key={c.id}>
            <b>{agentName(c.id)}</b>
            {c.error ? (
              <p role="alert">{c.error}</p>
            ) : (
              data && (
                <>
                  <p>
                    <CheckCircle2 size={13} /> 目录已核对 · 服务已开启 · MCP{" "}
                    {data.configured ? "已配置" : "未配置"} · Skill{" "}
                    {data.skill ? "已安装" : "未登记"}
                  </p>
                  <small>
                    {data.catalog.projectCheck ||
                      (data.session
                        ? data.indexed
                          ? "已匹配原会话"
                          : "原会话待客户端确认"
                        : "新对话")}{" "}
                    · {c.id === "deepseek" ? "插件在线" : "原生直收"} ·
                    正文未发送
                  </small>
                  {options.length ? (
                    <select
                      disabled={!!busy}
                      aria-label={"轻量模型 " + (i + 1)}
                      value={c.selected ?? 0}
                      onChange={(e) => {
                        select(i, +e.target.value);
                      }}
                    >
                      {options.map((m, j) => (
                        <option key={m.model} value={j}>
                          {m.model} · {m.effort}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p role="alert">
                      没有可确认的轻量档，本轮不会自动换用高强度模型。
                    </p>
                  )}
                </>
              )
            )}
          </section>
        );
      })}
    </div>
  );
}

export function Destinations({
  targets,
  disabled,
  select,
}: {
  targets: Target[];
  disabled: boolean;
  select: (i: number, v: Target) => void;
}) {
  const mode = targets.length,
    first = targets[0];
  return (
    <div className="direct-target">
      {targets.map((target, i) => (
        <label key={i}>
          <Icon id={target} />
          {mode === 1 ? "执行端" : "执行端 " + (i + 1)}
          <select
            value={target}
            disabled={disabled}
            aria-label={"执行端 " + (i + 1)}
            onChange={(e) => select(i, e.target.value as Target)}
          >
            {audience
              .filter((a) => !i || a !== first)
              .map((id) => (
                <option key={id} value={id}>
                  {agentName(id)}
                </option>
              ))}
          </select>
        </label>
      ))}
    </div>
  );
}
