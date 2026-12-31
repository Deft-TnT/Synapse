import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Folder,
  X,
  Zap,
} from "lucide-react";
import type { Snapshot } from "@agent-hud/protocol";
import { agentName } from "./session-desk";
import { Icon, type Open } from "./agent-icon";
import { AutoOpenSession } from "./AutoOpenSession";
import {
  lightModels,
  pair,
  relayText,
  type Catalog,
  type Relay,
} from "./relay";

const prompts = [
  "核对实现与需求，指出缺少的验证。",
  "检查最近变更，按风险列出问题和依据。",
  "分析现象，给出最短复现步骤和可能原因。",
];
export function RelaySheet({
  target,
  s,
  open,
  close,
}: {
  target: Relay;
  s: Snapshot | null;
  open: Open;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    text = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState(""),
    [message, setMessage] = useState(() => crypto.randomUUID());
  const [copied, copy] = useState(""),
    [hint, tell] = useState("");
  const [catalog, setCatalog] = useState<Catalog>(),
    [busy, load] = useState(false),
    [model, select] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [visible, setVisible] = useState(!!target.visible);
  const [requestedLow, requireLow] = useState(false);
  const to = pair(target.source);
  const choices = catalog ? lightModels(catalog) : [];
  const payload = relayText(
    { ...target, visible },
    note,
    message,
    choices.find((m) => m.model === model),
  );
  const configured = s?.settings.agentMessages;
  const disabled = [target.source, to].filter(
    (id) => !s?.providers.some((p) => p.id === id && p.enabled),
  );
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    text.current?.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    let live = true;
    if (isTauri() && s?.mode !== "demo" && configured && !disabled.length) {
      void Promise.all(
        [target.source, to].map(async (agent) => {
          const v = await invoke<{ installation: { configured: boolean } }>(
            "collaboration_settings",
            { action: "check", agent },
          );
          return v.installation.configured ? "" : agentName(agent);
        }),
      )
        .then((rows) => {
          if (live) setMissing(rows.filter(Boolean));
        })
        .catch(() => {
          if (live) tell("未能核实本机 MCP 配置，请在设置中检查。");
        });
    }
    return () => {
      live = false;
    };
  }, [target.source, to, configured, disabled.length, s?.mode]);
  const update = (v: string) => {
    setNote(v);
    setMessage(crypto.randomUUID());
    copy("");
  };
  const lookup = async () => {
    load(true);
    requireLow(true);
    copy("");
    tell("");
    try {
      const result = await invoke<Catalog>("collaboration_settings", {
        action: "catalog",
        agent: to,
      });
      setCatalog(result);
      const light = lightModels(result);
      if (light.length) {
        select(light[0].model);
        setMessage(crypto.randomUUID());
      } else
        tell(result.notice || "目录未确认有低强度可选的模型，未改变交接设置。");
    } catch {
      tell("无法查询模型，请在设置中检查客户端。");
    } finally {
      load(false);
    }
  };
  const write = async () => {
    try {
      await navigator.clipboard.writeText(payload);
      copy(payload);
    } catch {
      copy("failed");
    }
  };
  const same = !!payload && copied === payload;
  return (
    <dialog
      className="relay"
      ref={dialog}
      aria-labelledby="relay-title"
      onCancel={close}
    >
      <header>
        <h2 id="relay-title">{target.previous ? "续接上一轮" : "双端接力"}</h2>
        <button className="icon-button" aria-label="关闭交接单" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <div className="route">
        <Icon id={target.source} />
        {agentName(target.source)}
        <ArrowRight size={16} />
        <Icon id={to} />
        {agentName(to)}
        <span>只读请求</span>
      </div>
      <p className="relay-path">
        <Folder size={14} />
        {target.path}
      </p>
      <label htmlFor="relay-note">交给 {agentName(to)} 的问题</label>
      <textarea
        ref={text}
        id="relay-note"
        maxLength={1800}
        value={note}
        onChange={(e) => update(e.target.value)}
        placeholder="写清要核对的内容。不会自动附上对话或文件。"
      />
      <div className="relay-presets">
        {["核对需求", "风险审查", "故障定位"].map((v, i) => (
          <button
            key={v}
            onClick={() => {
              update((note ? note.trimEnd() + "\n" : "") + prompts[i]);
              text.current?.focus();
            }}
          >
            {v}
          </button>
        ))}
      </div>
      {!target.previous && (
        <label className="relay-visible">
          <input
            type="checkbox"
            checked={visible}
            disabled={busy}
            onChange={(e) => {
              setVisible(e.target.checked);
              select("");
              setCatalog(undefined);
              requireLow(false);
              tell("");
              update(note);
            }}
          />
          在指定对话接收
        </label>
      )}
      {!visible && (
        <div className="relay-destination">
          {to === "codex" && isTauri() && s?.mode !== "demo" && (
            <AutoOpenSession compact />
          )}
          <small className="relay-guide">
            {to === "codex"
              ? "先核对同目录的 Codex 项目。首次使用请在 Codex 确认文件夹。本轮结束后打开原对话，便于侧栏载入项目。"
              : target.previous
                ? "本轮将核对原会话的目录和项目。结束后可从协作任务打开原对话。"
                : "自动派发会核对同一目录。agy 命令行对话可能不在反重力桌面显示。需要在桌面对话里执行时，请选择「在指定对话接收」。"}
          </small>
        </div>
      )}
      {visible ? (
        <small className="relay-guide">
          使用目标对话当前模型。发起后到「协作任务」复制领取指令，在同一目录的
          {agentName(to)}对话里发送，5 分钟内有效。
        </small>
      ) : (
        <div className="relay-model">
          {choices.length ? (
            <select
              aria-label="本次交接模型"
              value={model}
              onChange={(e) => {
                select(e.target.value);
                update(note);
              }}
            >
              <option value="">沿用交接设置</option>
              {choices.map((m) => (
                <option key={m.model} value={m.model}>
                  {m.model} · {m.effort}
                </option>
              ))}
            </select>
          ) : (
            <>
              {requestedLow ? (
                <button
                  disabled={busy}
                  onClick={() => {
                    requireLow(false);
                    tell("");
                    setMessage(crypto.randomUUID());
                  }}
                >
                  改为沿用交接设置
                </button>
              ) : (
                <small>模型沿用交接设置</small>
              )}
              {isTauri() && s?.mode !== "demo" && (
                <button disabled={busy} onClick={lookup}>
                  <Zap size={13} />
                  {busy ? "正在查询…" : "选用低强度模型"}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {hint && <small role="status">{hint}</small>}
      {note.trim() && !payload && (
        <p role="alert">检测到疑似凭据，请删除敏感内容再复制。</p>
      )}
      {payload && (!requestedLow || choices.length > 0) && (
        <details
          key={copied === "failed" ? "manual" : "preview"}
          open={copied === "failed" || undefined}
        >
          <summary>预览交接单</summary>
          <pre>{payload}</pre>
        </details>
      )}
      <small className="relay-guide">
        {disabled.length
          ? "请先开启 " + disabled.map(agentName).join("、") + " 的后台监控。"
          : !configured
            ? "请先在设置中开启协作投递服务。"
            : missing.length
              ? "未检测到 " +
                missing.join("、") +
                " 的全局 MCP 配置。请检查项目配置或在设置中安装。"
              : target.previous
                ? "将交接单粘贴到原发起会话，执行端会续接上轮上下文。"
                : "复制后粘贴到原发起会话，确认再发送。请在客户端核对工具权限。"}
      </small>
      <footer>
        <button
          disabled={!target.session || target.session.startsWith("await-")}
          onClick={() => open(target.source, target.session)}
        >
          打开发起会话 <ArrowUpRight size={14} />
        </button>
        <button
          className="primary"
          onClick={write}
          disabled={!payload || busy || (requestedLow && !choices.length)}
        >
          {same ? <Check size={15} /> : <Copy size={15} />}
          {same ? "已复制交接单" : "复制交接单"}
        </button>
      </footer>
      {copied === "failed" && (
        <p role="alert">无法访问剪贴板，请从预览中手动复制。</p>
      )}
    </dialog>
  );
}
