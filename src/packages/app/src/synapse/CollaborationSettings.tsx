import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { agents } from "./state";

type Defaults = {
  model: string | null;
  effort: string | null;
  repair_limit: number;
};
type Status = {
  configured: boolean;
  skill: boolean;
  index?: boolean;
  custom?: boolean;
  last_connection?: number;
};
function Client({ agent }: { agent: (typeof agents)[number] }) {
  const [defaults, set] = useState<Defaults>({
    model: null,
    effort: null,
    repair_limit: 0,
  });
  const [catalog, showCatalog] = useState<{
    models: { id: string; efforts?: string[] }[];
    default?: string;
    cliEfforts?: string[];
    notice?: string;
  }>();
  const efforts =
    catalog?.models.find((m) => m.id === (defaults.model || catalog.default))
      ?.efforts ??
    catalog?.cliEfforts ??
    [];
  const [installation, status] = useState<Status>(),
    [message, notify] = useState(""),
    [busy, working] = useState(false);
  useEffect(() => {
    let live = true;
    if (isTauri())
      void invoke<{ defaults: Defaults; installation: Status }>(
        "collaboration_settings",
        { agent: agent.id, action: "check" },
      )
        .then((v) => {
          if (live) {
            set(v.defaults);
            status(v.installation);
          }
        })
        .catch((e) => {
          if (live) notify(String(e));
        });
    return () => {
      live = false;
    };
  }, [agent.id]);
  const [editor, setEditor] = useState<{
    original: string;
    text: string;
    path: string;
  }>();
  async function act(action: string, values: unknown = defaults) {
    working(true);
    try {
      if (action === "catalog") {
        const result = await invoke<NonNullable<typeof catalog>>(
          "collaboration_settings",
          { agent: agent.id, action },
        );
        showCatalog(result);
        notify(result.notice || "已读取客户端模型目录");
        return;
      }
      if (["edit", "write", "reset"].includes(action)) {
        const data = await invoke<{ text: string; path: string }>(
          "collaboration_settings",
          { agent: agent.id, action, values },
        );
        setEditor({ ...data, original: data.text });
        notify(action === "edit" ? "" : "Skill 已保存");
        return;
      }
      const v = await invoke<{ installation?: Status }>(
        "collaboration_settings",
        { agent: agent.id, action, values },
      );
      if (v.installation) status(v.installation);
      notify(
        action === "save"
          ? "已保存交接偏好"
          : action === "check"
            ? "已检查本机配置与最近连接"
            : "已更新本机配置，客户端重载后生效",
      );
    } catch (e) {
      notify(String(e));
    } finally {
      working(false);
    }
  }
  return (
    <details className="receipt">
      <summary>
        <strong>{agent.name}</strong>
        <span>{installation?.configured ? "MCP 已配置" : "MCP 未配置"}</span>
      </summary>
      <button disabled={busy} onClick={() => act("catalog")}>
        查询模型和推理等级
      </button>
      <datalist id={agent.id + "-models"}>
        {catalog?.models.map((m) => (
          <option key={m.id} value={m.id} />
        ))}
      </datalist>
      <datalist id={agent.id + "-efforts"}>
        {efforts.map((e) => (
          <option key={e} value={e} />
        ))}
      </datalist>
      <div className="setting-row">
        <label>
          默认交接模型{" "}
          <input
            list={agent.id + "-models"}
            aria-label={agent.name + " 默认模型"}
            placeholder="使用客户端默认值"
            value={defaults.model ?? ""}
            onChange={(e) =>
              set({ ...defaults, model: e.target.value.trim() || null })
            }
          />
        </label>
        <label>
          推理等级{" "}
          <input
            list={agent.id + "-efforts"}
            disabled={!!catalog && !efforts.length && !defaults.effort}
            aria-label={agent.name + " 推理等级"}
            placeholder="使用客户端默认值"
            value={defaults.effort ?? ""}
            onChange={(e) =>
              set({ ...defaults, effort: e.target.value.trim() || null })
            }
          />
        </label>
      </div>
      <div className="setting-row">
        <label>
          授权自动修复上限{" "}
          <select
            value={defaults.repair_limit ?? 0}
            onChange={(e) =>
              set({ ...defaults, repair_limit: Number(e.target.value) })
            }
          >
            {[0, 1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n ? n + " 轮" : "关闭"}
              </option>
            ))}
          </select>
        </label>
        <button disabled={busy} onClick={() => act("save")}>
          保存偏好
        </button>
      </div>
      <p>
        Skill {installation?.skill ? "已安装" : "未安装"} · 最近连接{" "}
        {installation?.last_connection
          ? new Date(installation.last_connection).toLocaleString()
          : "暂不可用"}
      </p>
      <div className="filters">
        {[
          ["install", "安装"],
          ["update", "更新／修复"],
          ["uninstall", "卸载"],
          ["check", "检查连接"],
        ].map(([a, label]) => (
          <button key={a} disabled={busy} onClick={() => act(a)}>
            {label}
          </button>
        ))}
      </div>
      <div className="setting-row">
        <button
          disabled={busy || !installation?.skill}
          onClick={() => act("edit")}
        >
          编辑本端 Skill
        </button>
        <label>
          <input
            type="checkbox"
            disabled={busy || !installation?.skill}
            checked={!!installation?.index}
            onChange={(e) => act("index", { enabled: e.target.checked })}
          />{" "}
          可选常驻触发索引
        </label>
      </div>
      {editor && (
        <section>
          <p className="mono">{editor.path}</p>
          <textarea
            aria-label={agent.name + " Skill 正文"}
            rows={12}
            style={{ width: "100%" }}
            value={editor.text}
            onChange={(e) => setEditor({ ...editor, text: e.target.value })}
          />
          <div className="filters">
            <button disabled={busy} onClick={() => act("write", editor)}>
              保存定制
            </button>
            <button disabled={busy} onClick={() => act("reset", editor)}>
              恢复本端默认模板
            </button>
            <button onClick={() => setEditor(undefined)}>关闭编辑</button>
          </div>
        </section>
      )}
      {["claude", "deepseek"].includes(agent.id) && (
        <div className="filters">
          {[
            ["install", "安装会话插件"],
            ["remove", "卸载会话插件"],
          ].map(([a, label]) => (
            <button
              key={a}
              disabled={busy}
              onClick={() => {
                working(true);
                void invoke("native_" + agent.id + "_plugin", { action: a })
                  .then(() => notify("会话插件已更新"))
                  .catch((e) => notify(String(e)))
                  .finally(() => working(false));
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
export function CollaborationSettings() {
  return (
    <section className="settings-group">
      <h3>协作模型与全局接入</h3>
      {agents.map((agent) => (
        <Client key={agent.id} agent={agent} />
      ))}
    </section>
  );
}
