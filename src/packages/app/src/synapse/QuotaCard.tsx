import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { RotateCw, Terminal } from "lucide-react";
import type { Snapshot, Quota } from "@agent-hud/protocol";
import { readings, resetText, stamp, unknown } from "./state";
import {
  manualQuotas,
  preferAgyUsage,
  type Pool,
  type Reading,
} from "./agy-usage";

function useAgy(enabled: boolean) {
  const [data, set] = useState<Reading | null>(null);
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  useEffect(() => {
    if (!enabled) {
      set(null);
      fail("");
      return;
    }
    let live = true;
    const accept = (next: Reading | null) => {
      if (!live) return;
      if (!next) set(null);
      else
        set((last) =>
          !last || next.observedAt > last.observedAt ? next : last,
        );
    };
    let updated = false;
    const stop = listen<Reading | null>("synapse:agy-usage", (e) => {
      updated = true;
      accept(e.payload);
    });
    void stop
      .then(() =>
        invoke<Reading | null>("synapse_agy_usage", { refresh: false }),
      )
      .then((value) => {
        if (!updated) accept(value);
      })
      .catch(() => {});
    return () => {
      live = false;
      void stop.then((f) => f()).catch(() => {});
    };
  }, [enabled]);
  const refresh = async () => {
    if (!enabled || pending) return;
    wait(true);
    fail("");
    try {
      set(await invoke<Reading>("synapse_agy_usage", { refresh: true }));
    } catch (e) {
      fail(
        typeof e === "string"
          ? e
          : "本次未能获取额度。请在终端检查 agy 登录状态。",
      );
    } finally {
      wait(false);
    }
  };
  return { data, error, pending, refresh };
}

export function quotaLabel(q: Quota) {
  if (q.windowDurationSeconds === 18_000 || /^(5h|5\s*小时)/i.test(q.name))
    return "5 小时额度";
  if (q.windowDurationSeconds === 604_800 || /week|周/i.test(q.name))
    return "每周额度";
  return q.name;
}
function QuotaWindow({
  q,
  now,
  manual,
}: {
  q: Quota;
  now: number;
  manual: boolean;
}) {
  const percent =
    q.usedPercent == null || !Number.isFinite(q.usedPercent)
      ? null
      : Math.max(0, Math.min(100, 100 - q.usedPercent));
  const expired = q.resetAt && Date.parse(q.resetAt) <= now;
  return (
    <div
      className={
        "quota" +
        (expired || q.status === "stale"
          ? " stale"
          : percent != null && percent <= 15
            ? " limited"
            : "")
      }
    >
      <div className="reading">
        <span>{quotaLabel(q)}</span>
        <strong>
          {percent == null
            ? unknown
            : percent.toLocaleString("zh-CN", { maximumFractionDigits: 1 }) +
              "% 剩余"}
        </strong>
      </div>
      {percent != null && (
        <progress
          max={100}
          value={percent}
          aria-label={quotaLabel(q) + "剩余量"}
        />
      )}
      {q.status === "stale" && <small>上次读数 · {stamp(q.observedAt)}</small>}
      {q.resetAt && (
        <small title={"刷新时间 " + stamp(q.resetAt)}>
          {expired
            ? manual
              ? "已到刷新时间，可再次读取"
              : resetText(q, now)
            : resetText(q, now) + " 后重置"}
        </small>
      )}
    </div>
  );
}

export function Quotas({
  s,
  id,
  active = true,
  main = false,
}: {
  s: Snapshot | null;
  id: string;
  active?: boolean;
  main?: boolean;
}) {
  const { quotas: live, balances, accounts } = readings(s, id);
  const provider = s?.providers.find((a) => a.id === id);
  const ag = id === "antigravity";
  const supported =
    ag && isTauri() && s?.mode !== "demo" && !!provider?.enabled;
  const { data, error, pending, refresh } = useAgy(supported);
  const manual =
    supported && preferAgyUsage(data, live, accounts[0]?.checkedAt);
  const [pool, setPool] = useState<Pool>("gemini");
  const pools = Array.from(new Set(data?.buckets.map((b) => b.pool)));
  const chosen = pools.includes(pool) ? pool : pools[0];
  const quotas = manual && data ? manualQuotas(data, chosen) : live;
  const [now, setNow] = useState(Date.now);
  const ticking = quotas.some((q) => q.resetAt && Date.parse(q.resetAt) > now);
  useEffect(() => {
    if (!ticking || !active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, active]);
  if (!provider?.enabled) return <p className="quota-empty">后台监控已关闭</p>;
  const account = !manual ? accounts[0] : undefined;
  const label = account?.label?.trim();
  const button = supported && main && (
    <button
      type="button"
      className="quota-refresh"
      disabled={pending}
      onClick={refresh}
      title="仅本次运行官方 agy usage --json"
    >
      <RotateCw size={12} />
      {pending ? "读取中…" : "读取额度"}
    </button>
  );
  const empty = !quotas.length && !balances.length;
  return (
    <div className="quotas">
      {label && (
        <strong className="account-label" title={label}>
          {label}
        </strong>
      )}
      {empty && (
        <div className="quota-empty">
          {ag ? (
            <>
              <span>
                <Terminal size={14} />
                官方 CLI 额度
              </span>
              <small>
                {accounts.length
                  ? "已收到状态行回调，暂无周期额度。"
                  : main
                    ? "桌面版未提供额度。登录 agy 后可按需读取。"
                    : "请在监控面板通过 agy 读取额度。"}
              </small>
            </>
          ) : (
            <>
              <span>
                {provider.detected ? "暂无额度读数" : "未检测到客户端"}
              </span>
              <small>
                {provider.detected
                  ? "等待客户端上报额度或余额"
                  : "开启客户端后自动检测"}
              </small>
            </>
          )}
        </div>
      )}
      {manual && pools.length > 1 && (
        <div className="quota-pools" role="group" aria-label="额度分组">
          {(["gemini", "3p"] as Pool[]).map((v) => (
            <button
              key={v}
              onClick={() => setPool(v)}
              aria-pressed={v === chosen}
            >
              {v === "gemini" ? "Gemini" : "其他模型"}
            </button>
          ))}
        </div>
      )}
      {quotas.map((q) => (
        <QuotaWindow key={q.id} q={q} now={now} manual={manual} />
      ))}
      {account?.stale && (
        <small>账户读数已过期 · {stamp(account.checkedAt)}</small>
      )}
      {!manual &&
        balances.map((b) => (
          <div className="reading" key={b.id}>
            <span>{b.label || "账户余额"}</span>
            <strong>
              {b.currency} {b.amount?.toLocaleString("zh-CN") ?? unknown}
            </strong>
          </div>
        ))}
      {(manual || button) && (
        <div className="quota-source">
          {manual && (
            <small title={stamp(data?.observedAt)}>
              agy · {stamp(data?.observedAt).split(" ").at(-1)}
            </small>
          )}
          {button}
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
