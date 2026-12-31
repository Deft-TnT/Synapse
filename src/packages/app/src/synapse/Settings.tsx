import { AutoOpenSession } from "./AutoOpenSession";
import { SoftwareUpdate } from "./SoftwareUpdate";
import { QuotaSettings } from "./QuotaSettings";
import { useEffect, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MonitorCog } from "lucide-react";
import { agents, type Preferences, unknown } from "./state";
import { update } from "./preferences";
import { Icon } from "./Monitor";
import type { Snapshot } from "@agent-hud/protocol";
import brand from "@agent-hud/ui/assets/synapse-128.png";

import { CollaborationSettings } from "./CollaborationSettings";
export { brand };
import { ThemePicker } from "./ThemePicker";
function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <span>{name}</span>
      {children}
    </div>
  );
}
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      <span />
    </label>
  );
}
type Props = {
  version: string;
  replayIntro: () => void;
  setIntervalMinutes: (n: number) => void;
  connectAgy: (paths: string[]) => void;
  p: Preferences;
  s: Snapshot | null;
  setCollaboration: (value: boolean) => void;
  setProvider: (id: string, enabled: boolean) => void;
  setQuota: (id: string, level: string) => void;
  setLogin: (v: boolean) => void;
  busy: boolean;
};
export function Settings({
  version,
  replayIntro,
  setIntervalMinutes,
  connectAgy,
  p,
  s,
  setProvider,
  setQuota,
  setLogin,
  setCollaboration,
  busy,
}: Props) {
  const [launchers, setLaunchers] = useState<Record<string, string>>({});
  const [notice, notify] = useState("");
  useEffect(() => {
    if (isTauri())
      void invoke<Record<string, string>>("client_launcher", {
        action: "list",
        agent: agents[0].id,
      })
        .then(setLaunchers)
        .catch((e) => notify(String(e)));
  }, []);
  const save = async (id: string) => {
    try {
      await invoke("client_launcher", {
        action: "set",
        agent: id,
        path: launchers[id] || "",
      });
      notify("已保存启动入口");
    } catch (e) {
      notify(String(e));
    }
  };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <p>客户端、桌面显示与通知偏好</p>
        </div>
      </div>
      <section className="settings-group">
        <h3>外观与桌面</h3>
        <Row name="外观主题">
          <ThemePicker value={p.theme} />
        </Row>
        <Row name="显示桌面悬浮条">
          <Toggle
            label="显示桌面悬浮条"
            checked={p.bar}
            onChange={() => update({ bar: !p.bar })}
          />
        </Row>
        <Row name="悬浮条置顶">
          <Toggle
            label="悬浮条置顶"
            checked={p.topmost}
            onChange={() => update({ topmost: !p.topmost })}
          />
        </Row>
        <Row name="悬浮条透明度">
          <label>
            {p.opacity}%{" "}
            <input
              aria-label="悬浮条透明度"
              type="range"
              min="55"
              max="100"
              value={p.opacity}
              onChange={(e) => update({ opacity: +e.target.value })}
            />
          </label>
        </Row>
        <Row name="悬浮条位置">
          <button onClick={() => update({ anchor: null })}>恢复默认位置</button>
        </Row>
      </section>
      <section className="settings-group">
        <Row name="协作投递服务">
          <Toggle
            label="协作投递服务"
            checked={!!s?.settings.agentMessages}
            onChange={() => setCollaboration(!s?.settings.agentMessages)}
          />
        </Row>
        <AutoOpenSession />
        <Row name="夜间合并完成提醒">
          <Toggle
            label="夜间合并完成提醒"
            checked={p.quietNight}
            onChange={() => update({ quietNight: !p.quietNight })}
          />
        </Row>
        <p className="hint">
          23:00 至次日
          08:00，普通完成记录留到「离开后」查看。审批和失败提醒照常显示。
        </p>
      </section>
      <QuotaSettings {...{ s, busy, setIntervalMinutes, connectAgy }} />
      <CollaborationSettings />
      <section className="settings-group">
        <h3>
          <MonitorCog size={16} /> 客户端
        </h3>
        <div className="client-config columns">
          <span>客户端</span>
          <span>后台监控</span>
          <span>悬浮条图标</span>
        </div>
        {agents.map((a) => {
          const backend = s?.providers.find((v) => v.id === a.id);
          return (
            <div className="client-config" key={a.id}>
              <span>
                <Icon id={a.id} />
                {a.name}
              </span>
              <Toggle
                label={a.name + " 后台监控"}
                disabled={busy || !backend}
                checked={!!backend?.enabled}
                onChange={() => setProvider(a.id, !backend?.enabled)}
              />
              <input
                aria-label={a.name + " 悬浮条图标"}
                type="checkbox"
                checked={p.visible.includes(a.id)}
                onChange={(e) =>
                  update({
                    visible: e.target.checked
                      ? [...p.visible, a.id]
                      : p.visible.filter((i) => i !== a.id),
                  })
                }
              />
            </div>
          );
        })}
        {!p.visible.length && <p className="hint">未选择显示的 Agent</p>}
      </section>
      {s?.providers.some((v) => v.quotaReading) && (
        <section className="settings-group">
          <h3>额度自动读取</h3>
          {s.providers
            .filter((v) => v.quotaReading && agents.some((a) => a.id === v.id))
            .map((v) => (
              <Row key={v.id} name={agents.find((a) => a.id === v.id)!.name}>
                <select
                  aria-label={v.name + " 额度自动读取"}
                  disabled={busy}
                  value={v.quotaReading!.level}
                  onChange={(e) => setQuota(v.id, e.target.value)}
                >
                  {v.quotaReading!.choices.map((level) => (
                    <option key={level} value={level}>
                      {
                        {
                          off: "关闭",
                          official: "官方接口",
                          full: "所有可用来源",
                        }[level]
                      }
                    </option>
                  ))}
                </select>
              </Row>
            ))}
        </section>
      )}
      {isTauri() && (
        <section className="settings-group">
          <details>
            <summary>本地客户端启动入口</summary>
            <p className="hint">
              无法激活已有客户端时，使用指定的程序或 Windows 终端快捷方式。
            </p>
            {agents.map((a) => (
              <Row key={a.id} name={a.name}>
                <div className="launch-path">
                  <input
                    className="mono"
                    aria-label={a.name + " 启动路径"}
                    placeholder=".exe / .lnk"
                    value={launchers[a.id] || ""}
                    onChange={(e) =>
                      setLaunchers((v) => ({ ...v, [a.id]: e.target.value }))
                    }
                  />
                  <button onClick={() => void save(a.id)}>保存</button>
                </div>
              </Row>
            ))}
            {notice && <p role="status">{notice}</p>}
          </details>
        </section>
      )}
      <section className="settings-group">
        <h3>通知与启动</h3>
        <Row name="任务完成通知">
          <Toggle
            label="任务完成通知"
            checked={p.notify}
            onChange={() => update({ notify: !p.notify })}
          />
        </Row>
        <Row name="隐藏通知标题与项目路径">
          <input
            type="checkbox"
            checked={p.privateNotices}
            onChange={() => update({ privateNotices: !p.privateNotices })}
          />
        </Row>
        <Row name="通知停留时间">
          <select
            aria-label="通知停留时间"
            value={p.timeout}
            onChange={(e) => update({ timeout: +e.target.value })}
          >
            {[3, 6, 10, 20, 30].map((n) => (
              <option value={n} key={n}>
                {n} 秒
              </option>
            ))}
          </select>
        </Row>
        <Row name="开机自启动">
          {s?.connection.system?.launchAtLogin.supported ? (
            <Toggle
              label="开机自启动"
              disabled={busy}
              checked={s.connection.system.launchAtLogin.enabled}
              onChange={() =>
                setLogin(!s.connection.system!.launchAtLogin.enabled)
              }
            />
          ) : (
            <small>{unknown}</small>
          )}
        </Row>
        <Row name="关闭主窗口">
          <small>收起至系统托盘</small>
        </Row>
      </section>
      <section className="settings-group" id="synapse-about">
        <h3>关于与软件更新</h3>
        <div className="about">
          <img src={brand} alt="" />
          <div>
            <strong>Synapse · 思脉 {version && `v${version}`}</strong>
            <small>四端协作与本机运行监控</small>
          </div>
        </div>
        <SoftwareUpdate />
        <div className="setting-row">
          <button onClick={replayIntro}>重播启动动画</button>
        </div>
      </section>
    </>
  );
}
