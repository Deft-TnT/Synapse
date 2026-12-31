import { serviceProject } from "./agy-projects.ts";
import type { ProjectGate } from "./project-gate.ts";
import { bare } from "./binding.ts";
import {
  cliStart,
  codexStart,
  conversation,
  type Data,
} from "./native-clients.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
export { DeliveryRefused };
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
  native = { cliStart, codexStart, conversation, serviceProject },
  readOnly = false,
  resume?: string,
  gate: ProjectGate = {},
) {
  let receipt: Data;
  if (target === "codex")
    receipt = await native.codexStart(
      project,
      text,
      choice,
      resume,
      notify,
      readOnly ? "read-only" : undefined,
      title,
      gate,
    );
  else if (target === "antigravity" && route === "service") {
    if (resume)
      throw new DeliveryRefused(
        "Antigravity 此授权入口暂不支持续接，请使用 agy CLI",
      );
    const projectId = native.serviceProject(project);
    await gate.check?.();
    const data = await native.conversation("CreateConversation", {
      projectId,
      title,
      prompt: [{ text }],
      tags: ["synapse", id],
      ...(choice.model ? { model: choice.model } : {}),
    });
    receipt = {
      session_id: data.conversation?.id,
      route: "ConversationService",
      project_id: projectId,
      project_scope: "desktop",
    };
  } else if (target === "deepseek") {
    const data = await host("synapse_start_deepseek", { task_id: id });
    if (data.delivered === false)
      throw new DeliveryRefused(data.reason || "DeepSeek Harness 拒绝投递");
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
      resume,
      notify,
      gate,
    );
  if (!receipt.session_id) throw Error("Missing native session receipt");
  const session = bare(target, receipt.session_id);
  if (resume && session !== resume) throw Error("客户端返回了不同的执行会话");
  return { ...receipt, session_id: session };
}
