import { canonical } from "./binding.ts";
import { codexCatalog, type Data } from "./native-clients.ts";
import { desktopProject } from "./codex-desktop.ts";
import { agyHasProject, agyProject } from "./agy-projects.ts";
import { catalog } from "./task-bridge.ts";
import { DeliveryRefused } from "./delivery-errors.ts";

// No project creation, model turn, thread resume or foreground activation here.
export async function checkCodexSession(
  call: (method: string, params: Data) => Promise<Data>,
  project: string,
  session: string,
) {
  const blocked = "无法在该项目中确认原 Codex 对话。请打开原对话核对后重试。";
  const row = await call("thread/read", {
    threadId: session,
    includeTurns: false,
  }).then(
    (r) => r.thread,
    () => null,
  );
  if (!row || row.id !== session || !row.cwd)
    throw new DeliveryRefused(blocked);
  let exact = false;
  try {
    exact = canonical(row.cwd) === project;
  } catch {}
  if (!exact) throw new DeliveryRefused(blocked);
  if (row.status?.type === "active")
    throw new DeliveryRefused("原 Codex 对话正在执行，请稍后再问。");
  return "已核对原 Codex 对话";
}
export async function probeCatalog(
  agent: string,
  cwd: string,
  session?: string,
) {
  try {
    const project = canonical(cwd);
    if (agent === "codex") {
      return await codexCatalog(cwd, async (call) => {
        const desktop = await desktopProject(project);
        if (session) return checkCodexSession(call, project, session);
        return desktop
          ? "已匹配 Codex 侧栏项目"
          : "发送时核对并登记 Codex 项目";
      });
    }
    if (agent === "antigravity") {
      const id = agyProject(project);
      if (session && (!id || !(await agyHasProject(session, id))))
        throw new DeliveryRefused(
          "无法在该项目中确认反重力原对话。请先核对项目。",
        );
      const models = await catalog(agent, cwd, true);
      return {
        ...models,
        projectCheck: session
          ? "已核对原反重力对话"
          : id
            ? "已匹配反重力项目"
            : "发送时登记反重力项目",
      };
    }
    if (agent === "deepseek") return await catalog(agent, cwd);
    throw new DeliveryRefused("请选择支持的工作台客户端。");
  } catch (error) {
    if (error instanceof DeliveryRefused)
      return { models: [], notice: error.message };
    throw error;
  }
}
