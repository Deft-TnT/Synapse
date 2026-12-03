import { trackTurn } from "./active-turns.ts";
import { spawn } from "node:child_process";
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
) {
  const id = resume ?? randomUUID(),
    args = cliArguments(agent, choice, id, !!resume);
  if (agent === "antigravity") args.push("-p", text);
  const child = spawn(program(agent), args, {
    cwd,
    env: environment(),
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  child.stdin.on("error", () => {});
  child.stdin.end(agent === "claude" ? text : undefined);
  return await new Promise<Data>((resolve, reject) => {
    let bound = false;
    const fail = (e: Error) => {
      clearTimeout(timer);
      if (bound) notify?.("FAILED", e.message);
      else reject(e);
    };
    const timer = setTimeout(() => {
      child.kill();
      fail(Error("CLI session acceptance uncertain"));
    }, 12000);
    child.once("error", fail);
    child.once("close", (code) => {
      if (!bound || code !== 0)
        fail(Error(agent + " process ended with " + code));
      else
        notify?.(
          "PAUSED",
          "Native CLI ended. A structured executor report is required.",
        );
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (
        bound ||
        !(agent === "antigravity"
          ? m.event === "init"
          : m.type === "system" && m.subtype === "init")
      )
        return;
      const actual = m.session_id ?? m.conversation_id;
      if (
        typeof actual !== "string" ||
        !actual ||
        ((resume || agent === "claude") && actual !== id)
      ) {
        child.kill();
        fail(Error("Native session ID mismatch"));
        return;
      }
      clearTimeout(timer);
      bound = true;
      const release = trackTurn(agent, actual, async () => {
        if (!child.kill()) throw Error("Native stop failed");
      });
      child.once("close", release);
      resolve({
        session_id: actual,
        route: "cli",
        accepted_model: agent === "antigravity" ? m.init?.model : m.model,
      });
    });
  });
}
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
