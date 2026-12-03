import { bare } from "./binding.ts";
import {
  cliStart,
  codexStart,
  conversation,
  type Data,
} from "./native-clients.ts";
export async function dispatch(
  target: string,
  project: string,
  text: string,
  title: string,
  id: string,
  choice: Data,
  route: string,
  host: (name: string, args: Data) => Promise<Data>,
  notify: (s: string, m: string) => void,
  native = { cliStart, codexStart, conversation },
  readOnly = false,
) {
  let receipt: Data;
  if (target === "codex")
    receipt = await native.codexStart(
      project,
      text,
      choice,
      undefined,
      notify,
      readOnly ? "read-only" : undefined,
    );
  else if (target === "antigravity" && route === "service") {
    const data = await native.conversation("CreateConversation", {
      projectId: process.env.ANTIGRAVITY_PROJECT_ID,
      title,
      prompt: [{ text }],
      tags: ["synapse", id],
      ...(choice.model ? { model: choice.model } : {}),
    });
    receipt = {
      session_id: data.conversation?.id,
      route: "ConversationService",
    };
  } else if (target === "deepseek") {
    const data = await host("start_session", {
      client: target,
      folder: project,
      text,
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { reasoningEffort: choice.effort } : {}),
    });
    if (data.delivered !== true)
      throw Error(data.reason || "Harness did not confirm acceptance");
    receipt = { session_id: data.sessionId, route: "plugin" };
  } else
    receipt = await native.cliStart(
      target,
      project,
      text,
      choice,
      undefined,
      notify,
    );
  if (!receipt.session_id) throw Error("Missing native session receipt");
  return { ...receipt, session_id: bare(target, receipt.session_id) };
}
