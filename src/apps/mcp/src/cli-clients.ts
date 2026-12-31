import { agyResult } from "./native-usage.ts";
import { prepareAgy } from "./agy-projects.ts";
import { withRegistration, type ProjectGate } from "./project-gate.ts";
import { directory } from "./binding.ts";
import { trackTurn } from "./active-turns.ts";
import { AgyRefused, agyReceipt, agyNotice } from "./agy.ts";
import { checkedAgy } from "./client-process.ts";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { program, environment, type Data } from "./native-clients.ts";
export function cliArguments(
  agent: string,
  selection: Data,
  id: string,
  resume: boolean,
) {
  const args =
    agent === "claude"
      ? [
          "-p",
          "--verbose",
          "--output-format",
          "stream-json",
          resume ? "--resume" : "--session-id",
          id,
        ]
      : [
          "--no-server",
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          ...(resume ? ["--conversation", id] : []),
        ];
  if (selection.model) args.push("--model", selection.model);
  if (selection.effort) args.push("--effort", selection.effort);
  return args;
}
export async function cliStart(
  agent: string,
  cwd: string,
  text: string,
  choice: Data,
  resume?: string,
  notify?: (state: string, msg: string) => void,
  gate: ProjectGate = {},
) {
  cwd = directory(cwd);
  const id = resume ?? randomUUID(),
    args = cliArguments(agent, choice, id, !!resume);
  if (gate.direct && agent === "antigravity")
    args.push("--mode", "plan", "--disable-slash-commands");
  const exe =
    agent === "antigravity"
      ? await checkedAgy(!!resume).catch((e) => {
          throw new AgyRefused(agyNotice(e));
        })
      : program(agent);
  const start = (project?: Awaited<ReturnType<typeof prepareAgy>>) => {
    const child = spawn(exe, [...args, ...(project?.args ?? [])], {
      cwd,
      env: environment(agent),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return receiveInit(
      child,
      agent,
      cwd,
      text,
      choice,
      id,
      !!resume,
      notify,
      project?.confirm,
      gate.direct,
    );
  };
  return agent === "antigravity"
    ? withRegistration(agent, cwd, async () => {
        await gate.check?.();
        return start(await prepareAgy(cwd, resume, gate));
      })
    : start();
}

export function receiveInit(
  child: ChildProcessWithoutNullStreams,
  agent: string,
  cwd: string,
  text: string,
  choice: Data,
  id: string,
  resume: boolean,
  notify?: (state: string, msg: string) => void,
  confirm?: (session: string, init: Data) => Promise<Data>,
  direct?: (reply: Data) => void,
) {
  child.stdin.on("error", () => {});
  if (agent === "claude") child.stdin.end(text);
  return new Promise<Data>((resolve, reject) => {
    let nativeSession = "";
    let bound = false,
      checking = false,
      projectWarning = false;
    let ended = false,
      blocked = false;
    // Only a flag survives. Diagnostics can include prompt text or credentials.
    createInterface({ input: child.stderr }).on("line", (line) => {
      if (agent === "antigravity" && agyPermissionDenied(line)) blocked = true;
      if (
        /project.{0,240}(not found|invalid|failed)|failed to (?:load|create|open) project/i.test(
          line,
        )
      )
        projectWarning = true;
    });
    const fail = (e: Error) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (bound) notify?.("FAILED", e.message);
      else reject(e);
    };
    const timer = setTimeout(
      () => {
        child.kill();
        fail(
          agent === "antigravity"
            ? new AgyRefused(
                "反重力启动超时，未发送任务正文。请检查登录与 CLI 版本。",
              )
            : Error("CLI session acceptance uncertain"),
        );
      },
      agent === "antigravity" ? 30000 : 12000,
    );
    child.once("error", fail);
    child.once("close", (code) => {
      if (ended) return;
      if (!bound && agent === "antigravity") {
        fail(
          new AgyRefused(
            "反重力未确认新会话，未发送任务正文。请检查官方 CLI 是否支持流式输入，以及账号是否已登录。",
          ),
        );
        return;
      }
      if (bound && blocked) {
        notify?.(
          "WAITING_APPROVAL",
          "反重力本轮有工具需要授权。请检查 agy 的 Synapse 回传权限，核实原会话后再继续。",
        );
        return;
      }
      if (!bound || code !== 0)
        fail(Error(agent + " process ended with " + code));
      else
        notify?.(
          "PAUSED",
          "客户端已结束本轮，尚未收到结构化回传。请检查原会话与 Synapse MCP 的回传权限。",
        );
    });
    createInterface({ input: child.stdout }).on("line", async (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (direct && bound && !ended && !blocked && m?.event === "result") {
        const reply = agyResult(m.result, nativeSession);
        if (reply) {
          ended = true;
          direct(reply);
        }
        return;
      }
      if (
        ended ||
        checking ||
        bound ||
        !m ||
        !(agent === "antigravity"
          ? m.event === "init"
          : m.type === "system" && m.subtype === "init")
      )
        return;
      checking = true;
      const actual =
        agent === "antigravity"
          ? (m.conversation_id ?? m.session_id)
          : m.session_id;
      if (
        typeof actual !== "string" ||
        !actual ||
        ((resume || agent === "claude") && actual !== id)
      ) {
        child.kill();
        fail(
          agent === "antigravity"
            ? new AgyRefused("反重力会话与指定 ID 不一致，未发送任务正文。")
            : Error("Native session ID mismatch"),
        );
        return;
      }
      let receipt: Data;
      try {
        receipt =
          agent === "antigravity"
            ? agyReceipt(m.init, cwd, choice)
            : { accepted_model: m.model };
        if (confirm) {
          const project = await confirm(actual, m.init);
          if (ended) return;
          if (projectWarning)
            throw new AgyRefused("反重力未接受指定项目，任务正文未发送。");
          Object.assign(receipt, project);
        }
      } catch (error) {
        child.kill();
        fail(
          new AgyRefused(
            error instanceof AgyRefused || (!confirm && error instanceof Error)
              ? error.message
              : "反重力未确认任务目录或任务已取消，本轮未发送正文。",
          ),
        );
        return;
      }
      clearTimeout(timer);
      bound = true;
      nativeSession = actual;
      const release = trackTurn(agent, actual, async () => {
        if (!child.kill()) throw Error("Native stop failed");
      });
      child.once("close", release);
      // The official CLI emits init before reading the first line. Do not
      // send a prompt to an unconfirmed folder, session, model or effort.
      if (agent === "antigravity") child.stdin.end(agyPrompt(text));
      resolve({
        session_id: actual,
        route: "cli",
        ...receipt,
      });
    });
  });
}
export const agyPrompt = (text: string) =>
  JSON.stringify({ event: "user", message: { content: text } }) + "\n";
export const agyPermissionDenied = (line: string) =>
  /(?:permission|approval).{0,100}(?:required|denied|needed|blocked)|(?:denied|blocked|requires|needs).{0,100}(?:permission|approval)|permissions\.allow|(?:tool|mcp).{0,100}(?:denied|not allowed)/i.test(
    line,
  );
export async function conversation(
  method: "CreateConversation" | "ListConversations" | "GetConversation",
  body: Data,
) {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS,
    token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (
    !address ||
    !token ||
    !/^(127\.0\.0\.1|localhost|\[::1\]):[1-9][0-9]{0,4}$/.test(address)
  )
    throw Error("Antigravity authorized local ConversationService unavailable");
  const response = await fetch(
    "http://" + address + "/product.v1.ConversationService/" + method,
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": token,
      },
      body: JSON.stringify(body),
    },
  );
  if (!response.ok)
    throw Error(
      "ConversationService " + method + " returned " + response.status,
    );
  return (await response.json()) as Data;
}
