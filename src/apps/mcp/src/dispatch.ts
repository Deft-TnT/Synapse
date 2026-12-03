import { bare } from "./binding.ts";
import {
  cliStart,
  codexStart,
  conversation,
  type Data,
} from "./native-clients.ts";
export class DeliveryRefused extends Error {}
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
      title,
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
    const data = await host("synapse_start_deepseek", { task_id: id });
    if (data.delivered === false)
      throw new DeliveryRefused(data.reason || "DeepSeek Harness 拒绝创建会话");
    if (data.delivered !== true)
      throw Error(
        data.reason || "DeepSeek Harness 尚未确认首条消息，任务未自动重发",
      );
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
