import { useState } from "react";
import { ChevronRight, Info } from "lucide-react";
import type { Receipt } from "./task-feed";
import { agentName } from "./session-desk";
import { topic, tally, recentUsage, shortPath } from "./workbench-state";

export const fmt = (n: number) => n.toLocaleString("zh-CN");
export const budgetKey = "synapse.workbench.budget.v2";
export function limit() {
  try {
    const v = Number(localStorage.getItem(budgetKey));
    return Number.isSafeInteger(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}
export function Spend({
  rows,
  all,
  choose,
}: {
  rows: Receipt[];
  all: Receipt[];
  choose: (id: string) => void;
}) {
  const m = tally(rows),
    today = recentUsage(all);
  const [budget, set] = useState(limit);
  const [days, range] = useState("all");
  const shown = days === "today" ? recentUsage(rows) : m;
  const clients = new Map<
    string,
    { total: number; known: number; count: number }
  >();
  for (const line of shown.lines) {
    const name = agentName(line.r.to.client);
    const c = clients.get(name) ?? { total: 0, known: 0, count: 0 };
    c.count++;
    if (line.usage) {
      c.total += line.usage.input + line.usage.output;
      c.known++;
    }
    clients.set(name, c);
  }
  const met = !!budget && today.total >= budget;
  return (
    <section className="spend" aria-label="任务用量">
      <div className="work-stats">
        <div className="work-line">
          <span>已记录的执行端用量</span>
          <select
            aria-label="统计时间"
            value={days}
            onChange={(e) => range(e.target.value)}
          >
            <option value="all">全部记录</option>
            <option value="today">今天发起</option>
          </select>
        </div>
        <h2>
          {shown.known ? fmt(shown.total) : "暂不可用"}{" "}
          {shown.known > 0 && <small>词元</small>}
        </h2>
        <small>
          已核实 {shown.known} / {shown.lines.length} 轮 ·
          普通对话和无法归属的用量不计入
        </small>
        {shown.total > 0 && (
          <div className="spend-rail" aria-label="输入和输出占比">
            <i
              style={{
                width: ((shown.input - shown.cached) * 100) / shown.total + "%",
              }}
            />
            <i style={{ width: (shown.cached * 100) / shown.total + "%" }} />
            <i style={{ width: (shown.output * 100) / shown.total + "%" }} />
          </div>
        )}
        <div className="work-metrics">
          <span>
            输入 <b>{shown.known ? fmt(shown.input) : "—"}</b>
          </span>
          <span>
            其中缓存{" "}
            <b>
              {shown.cacheKnown ? fmt(shown.cached) : "—"}
              {shown.cacheKnown > 0 && shown.cacheKnown !== shown.known
                ? " 起"
                : ""}
            </b>
          </span>
          <span>
            输出 <b>{shown.known ? fmt(shown.output) : "—"}</b>
          </span>
          <span>
            额外交接{" "}
            <b>
              {shown.lines.some((l) => l.overhead != null)
                ? fmt(shown.overhead) + " 字符"
                : "—"}
            </b>
          </span>
        </div>
        {clients.size > 0 && (
          <div className="client-spend" aria-label="各执行端已知用量">
            {[...clients].map(([name, c]) => (
              <span key={name}>
                {name} <b>{c.known ? fmt(c.total) : "暂不可用"}</b>{" "}
                <small>
                  已核实 {c.known}/{c.count} 轮
                </small>
              </span>
            ))}
          </div>
        )}
        <p className="fine">
          <Info size={13} />
          缓存已包括在输入里，交接字符也不重复相加。这里不推算费用和剩余订阅次数。
        </p>
      </div>
      <div className="work-box budget">
        <div>
          <b>{met ? "已到提醒值" : "每日用量提醒"}</b>
          <p className="fine">
            今天
            {today.known
              ? "已知 " + fmt(today.total) + " 词元"
              : "尚无已核实用量"}{" "}
            · {today.direct}{" "}
            次直问。仅统计未清理的协作记录，超过时在发送前提醒。
          </p>
        </div>
        <select
          aria-label="每日用量提醒"
          value={budget}
          onChange={(e) => {
            const n = +e.target.value;
            set(n);
            localStorage.setItem(budgetKey, String(n));
          }}
        >
          <option value="0">关闭提醒</option>
          {[10000, 30000, 50000, 100000, 200000, 500000].map((n) => (
            <option key={n} value={n}>
              {fmt(n)} 词元
            </option>
          ))}
        </select>
      </div>
      <div className="work-box spend-list">
        <h3>各轮执行</h3>
        {!shown.lines.length && (
          <p className="fine">有协作任务后会在这里列出每一轮用量。</p>
        )}
        {shown.lines.map(({ r, usage, round, overhead }) => (
          <button key={r.id + ":" + round} onClick={() => choose(r.id)}>
            <span>
              <strong>{topic(r)}</strong>
              <small>
                {shortPath(r.project || "")} · {agentName(r.to.client)} · 第{" "}
                {round + 1} 轮
                {overhead != null ? " · 附加 " + fmt(overhead) + " 字符" : ""}
              </small>
            </span>
            <span>
              {usage ? fmt(usage.input + usage.output) + " 词元" : "暂不可用"}
              {usage && (
                <small>
                  输入 {fmt(usage.input)} · 输出 {fmt(usage.output)}
                </small>
              )}
            </span>
            <ChevronRight size={14} />
          </button>
        ))}
      </div>
    </section>
  );
}
