import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Send, ShieldCheck, X } from "lucide-react";
import { summary } from "./privacy";
import { localFolder } from "./relay";
import {
  choices,
  folderKey,
  savedAnswer,
  localMatches,
  recentUsage,
  type Launch,
  type Target,
} from "./workbench-state";
import { fmt, limit } from "./Spend";
import type { Receipt } from "./task-feed";

const modes = ["查本机记录", "只问一端", "两端复核"];
import { SearchHits, RepeatAnswer } from "./SearchHits";
import { Checks, Destinations, type Check, checkTargets } from "./DirectChecks";
type Props = {
  launch: Launch;
  paths: string[];
  rows: Receipt[];
  close: () => void;
  show: (id: string, sent: boolean) => void;
};
export function DirectSheet({ launch, paths, rows, close, show }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, change] = useState(launch.previous ? 1 : 0);
  const [path, folder] = useState(launch.path),
    [question, ask] = useState("");
  const [first, setFirst] = useState<Target>(launch.target || "codex"),
    [second, setSecond] = useState<Target>(
      first === "codex" ? "antigravity" : "codex",
    );
  const [busy, pending] = useState(""),
    [warning, warn] = useState("");
  const [checks, checked] = useState<Check[]>([]);
  const [agreed, confirm] = useState(false);
  const [receipt, renew] = useState(() => crypto.randomUUID());
  const locked = useRef(false);
  const previous = launch.previous?.id;
  const targets = mode === 2 ? [first, second] : [first];
  const today = recentUsage(rows),
    budget = limit();
  const alert = !!budget && today.total >= budget;
  const existing =
    mode !== 0 && !previous
      ? targets.map((t) => savedAnswer(rows, path, t, question)).find(Boolean)
      : undefined;
  const warnBefore = alert || mode === 2 || !!existing;
  const relevant = rows.filter(
    (r) => !path || folderKey(path) === folderKey(r.project),
  );
  const matches = localMatches(relevant, question);
  const valid = localFolder(path);
  const blocked = !!question && summary(question) !== question;
  const clients = checks.map((c) => {
    const sel = c.data && choices(c.id, c.data.catalog)[c.selected ?? 0];
    return { id: c.id, model: sel?.model, effort: sel?.effort || undefined };
  });
  const ready =
    checks.length === targets.length &&
    checks.every(
      (c, i) =>
        c.id === targets[i] &&
        !!c.data &&
        c.data.project === checks[0].data?.project &&
        !!clients[i].model,
    );
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const reset = () => {
    checked([]);
    warn("");
    confirm(false);
    renew(crypto.randomUUID());
  };
  const check = async () => {
    if (!valid || locked.current) return;
    locked.current = true;
    pending("check");
    warn("");
    confirm(false);
    try {
      checked(await checkTargets(targets, path, previous));
    } finally {
      locked.current = false;
      pending("");
    }
  };
  const start = async () => {
    if (
      !mode ||
      locked.current ||
      !ready ||
      !question.trim() ||
      blocked ||
      (warnBefore && !agreed)
    )
      return;
    locked.current = true;
    pending("send");
    warn("");
    try {
      const result = await invoke<{ ids: string[] }>("workbench_action", {
        action: "start",
        input: {
          message_id: receipt,
          clients,
          project: checks[0].data?.project,
          question: question.trim(),
          dual: mode === 2,
          previous,
        },
      });
      show(result.ids[0], true);
    } catch (e) {
      warn(summary(String(e)));
      locked.current = false;
      pending("");
    }
  };
  return (
    <dialog
      className="relay direct"
      ref={dialog}
      aria-label="选择处理方式"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{previous ? "续问原对话" : "选择处理方式"}</h2>
        <button
          className="icon-button"
          disabled={!!busy}
          onClick={close}
          aria-label="关闭处理方式"
        >
          <X size={16} />
        </button>
      </header>
      {!previous && (
        <div className="pick-route">
          {modes.map((label, i) => (
            <button
              key={label}
              disabled={!!busy}
              aria-pressed={i === mode}
              onClick={() => {
                change(i);
                reset();
              }}
            >
              <b>{label}</b>
              <small>{i ? i + " 个客户端" : "零模型调用"}</small>
            </button>
          ))}
        </div>
      )}
      <label>
        项目目录
        <input
          aria-label="工作目录"
          value={path}
          list="work-paths"
          spellCheck={false}
          placeholder={
            mode ? "输入或粘贴现有文件夹的绝对路径" : "留空搜索所有项目"
          }
          disabled={!!busy || !!previous}
          onChange={(e) => {
            folder(e.target.value);
            reset();
          }}
        />
        <datalist id="work-paths">
          {paths.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </label>
      {mode !== 0 && (
        <Destinations
          targets={targets}
          disabled={!!busy || !!previous}
          select={(i, v) => {
            if (i) setSecond(v);
            else {
              if (v === second) setSecond(first);
              setFirst(v);
            }
            reset();
          }}
        />
      )}
      <label>
        {mode ? "只读问题" : "搜索任务、测试或报告"}
        <textarea
          rows={2}
          maxLength={4000}
          aria-label="问题或关键词"
          disabled={!!busy}
          value={question}
          onChange={(e) => {
            ask(e.target.value);
            renew(crypto.randomUUID());
            confirm(false);
            warn("");
          }}
          placeholder={
            mode
              ? "尽量具体，例如「只检查导入逻辑，列出最重要的两处风险」。"
              : "输入关键词，如「测试失败」"
          }
        />
      </label>
      {!mode ? (
        <SearchHits matches={matches} show={show} />
      ) : (
        <>
          <p className="fine">
            {mode === 2
              ? "分别发送同一问题和目录，两个新对话各自作答，不互传报告。"
              : previous
                ? "仅续接原执行会话，保留原上下文，消耗可能增加。"
                : "仅向所选客户端发送问题，结果回到本机工作台。"}
            {targets.includes("antigravity")
              ? "反重力使用 agy 命令行，桌面侧栏可能不显示。"
              : ""}
          </p>
          {!valid && <p className="fine">请填写本机项目文件夹的绝对路径。</p>}
          {blocked && <p role="alert">疑似含密钥或凭据，已阻止发送。</p>}
          <Checks
            checks={checks}
            busy={!!busy}
            select={(i, n) => {
              checked(
                checks.map((x, k) => (i === k ? { ...x, selected: n } : x)),
              );
              renew(crypto.randomUUID());
              confirm(false);
            }}
          />
          {existing && (
            <RepeatAnswer existing={existing} busy={!!busy} show={show} />
          )}
          {alert && (
            <p role="alert">
              今天已记录 {fmt(today.total)} 词元，已达每日提醒值。
            </p>
          )}
          {warnBefore && ready && (
            <label className="consent">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => confirm(e.target.checked)}
              />
              {mode === 2
                ? "确认分别调用两个客户端"
                : existing
                  ? "仍要重新提问一次"
                  : "超过提醒值，仍确认发送一次"}
            </label>
          )}
          {warning && <p role="alert">{warning}</p>}
          <small>
            检查不会创建对话或调用模型。发送后沿用客户端审批规则，不自动重试。
          </small>
          <footer>
            <button onClick={check} disabled={!valid || !!busy}>
              <ShieldCheck size={15} />
              {busy === "check" ? "核对中…" : "检查环境"}
            </button>
            <button
              className="work-primary"
              onClick={start}
              disabled={
                !ready ||
                !!busy ||
                !question.trim() ||
                blocked ||
                (warnBefore && !agreed)
              }
            >
              <Send size={14} />
              {busy === "send"
                ? "提交中…"
                : mode === 2
                  ? "发送两端"
                  : "发送一次"}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}
