import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ChartNoAxesColumn, X } from "lucide-react";
import type { Session } from "@agent-hud/protocol";
import { Icon } from "./agent-icon";
import { contextPercent, agentName, tokenLabel } from "./session-desk";
import { summary, sessionTitle } from "./privacy";
import {
  count,
  recommendedBar,
  totals,
  usageBars,
  type Counters,
} from "./usage";

const number = (v?: number | null) => count(v)?.toLocaleString("zh-CN") ?? "—";
function Histogram({
  bars,
  period,
}: {
  bars: ReturnType<typeof usageBars>;
  period: boolean;
}) {
  const [index, pick] = useState(bars.length - 1);
  const at = Math.min(index, bars.length - 1);
  const selected = bars[at];
  const peak = recommendedBar(bars);
  const max = bars[peak].added || 1;
  const group = useRef<HTMLDivElement>(null);
  const detail =
    selected.label +
    " · 新增 " +
    number(selected.added) +
    (selected.compacted ? " · 已压缩" : "");
  return (
    <section className="turn-chart">
      <div className="chart-title">
        <h3>{period ? "最近时段" : "最近轮次"}</h3>
        <small>{period ? "每段 15 分钟" : "每轮新增词元"}</small>
        <button onClick={() => pick(peak)} disabled={at === peak}>
          定位峰值
        </button>
        <button
          onClick={() => pick(bars.length - 1)}
          disabled={at === bars.length - 1}
        >
          最新
        </button>
      </div>
      <div
        ref={group}
        className="usage-bars"
        tabIndex={0}
        role="slider"
        aria-label="选择用量记录"
        aria-valuemin={1}
        aria-valuemax={bars.length}
        aria-valuenow={at + 1}
        aria-valuetext={detail}
        onKeyDown={(e) => {
          const next = (
            {
              ArrowLeft: at - 1,
              ArrowDown: at - 1,
              ArrowRight: at + 1,
              ArrowUp: at + 1,
              Home: 0,
              End: bars.length - 1,
            } as Record<string, number>
          )[e.key];
          if (next != null) {
            e.preventDefault();
            pick(Math.max(0, Math.min(next, bars.length - 1)));
          }
        }}
      >
        {bars.map((b, i) => (
          <div
            key={i}
            aria-hidden="true"
            data-active={i === at}
            data-compressed={b.compacted}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") pick(i);
            }}
            onPointerDown={() => {
              pick(i);
              group.current?.focus({ preventScroll: true });
            }}
            title={b.label + " · 新增 " + number(b.added)}
          >
            <i style={{ height: (100 * b.outgoing) / max + "%" }} />
            <i style={{ height: (100 * b.incoming) / max + "%" }} />
          </div>
        ))}
      </div>
      <div className="usage-selection">
        <strong>{detail}</strong>
        <span>输入 {number(selected.incoming)}</span>
        <span>输出 {number(selected.outgoing)}</span>
      </div>
      <small>
        {selected.sub > 0
          ? "其中子任务新增 " + number(selected.sub) + "。"
          : ""}
        输入含缓存写入，输出含推理。用方向键逐项查看。
      </small>
    </section>
  );
}

export function UsageSheet({
  row,
  close,
}: {
  row: Session;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, set] = useState<Counters | null>();
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let live = true;
    // One read only. Deliberately avoid requesting a session transcript.
    if (isTauri())
      void invoke<Counters | null>("native_request", {
        method: "session_detail",
        params: { id: row.id, source: row.source, usageOnly: true },
      })
        .then((value) => {
          if (live) set(value);
        })
        .catch(() => {
          if (live) set(null);
        });
    else set(null);
    return () => {
      live = false;
      el.close();
    };
  }, [row.id, row.source]);
  const combined = {
    ...row,
    ...data,
    contextFill: data?.contextFill ?? row.contextFill,
  };
  const percent = contextPercent(combined);
  const bars = usageBars(combined.turnBars, combined.turnCount);
  const used = totals(combined.usage);
  const total = used?.total || count(row.tokens) || null;
  const context = count(data?.contextTokens ?? row.contextTokens);
  return (
    <dialog
      ref={dialog}
      className="relay usage-sheet"
      aria-labelledby="usage-title"
      onCancel={close}
    >
      <header>
        <h2 id="usage-title">
          <ChartNoAxesColumn size={19} />
          会话用量
        </h2>
        <button
          className="icon-button"
          aria-label="关闭会话用量"
          onClick={close}
        >
          <X size={17} />
        </button>
      </header>
      <div className="usage-name">
        <Icon id={row.source} />
        <strong>{sessionTitle(row.title) || "未命名会话"}</strong>
        <span>
          {summary(row.modelName || row.model) || agentName(row.source)}
        </span>
      </div>
      <dl className="usage-total">
        <div>
          <dt>累计词元</dt>
          <dd title={number(total)}>{tokenLabel(total ?? 0) ?? "—"}</dd>
        </div>
        <div>
          <dt>累计新增</dt>
          <dd title={number(used?.fresh)}>
            {used?.fresh === 0 ? "0" : (tokenLabel(used?.fresh ?? 0) ?? "—")}
          </dd>
        </div>
        <div>
          <dt>缓存读取占比</dt>
          <dd>{used?.rate != null ? used.rate + "%" : "—"}</dd>
        </div>
      </dl>
      {percent != null && (
        <div className={"usage-context" + (percent >= 80 ? " pressure" : "")}>
          <span>上下文 {percent}%</span>
          <progress max={100} value={percent} aria-label="上下文占用" />
          {context != null && <span>{number(context)} 词元</span>}
        </div>
      )}
      {bars.length ? (
        <Histogram bars={bars} period={combined.turnBars?.by === "period"} />
      ) : (
        <p className="usage-none" role="status">
          {data === undefined
            ? "正在读取本地用量…"
            : "此会话没有可用的分轮记录。"}
        </p>
      )}
      <div className="usage-notes">
        {used && (
          <div>
            {(
              [
                "input",
                "cacheWrite",
                "cacheRead",
                "output",
                "reasoning",
              ] as const
            ).map((k, i) => (
              <span key={k}>
                {["输入", "缓存写入", "缓存读取", "输出", "推理"][i]}{" "}
                <b>{number(combined.usage?.[k])}</b>
              </span>
            ))}
          </div>
        )}
        <small>
          本地快照含子任务。新增不含缓存读取，缓存占比按全部输入计算。
        </small>
      </div>
    </dialog>
  );
}
