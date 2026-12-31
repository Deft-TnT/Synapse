import { readFile, writeFile } from "node:fs/promises";
const root = new URL("../crates/collaboration/skill/", import.meta.url);
const template = (await readFile(new URL("SKILL.md", root), "utf8")).replaceAll(
  "\r\n",
  "\n",
);
const visible =
  "仅当用户明确要在指定对话里接收只读任务时，发起端才给 delegate_task 添加 delivery=visible、access=read、review=false、wait_mode=await，不传模型或推理等级，使用目标对话当前模型。收到 AWAITING_RECEIVER 后向用户展示领取参数并续等。领取端只在用户明确要求且当前目录一致时调用 accept_task({task_id,project_path})，按照返回的提示执行并调用 submit_result。过期或已领取时不要重复执行。";
const clients = {
  codex: ["Codex", "保持发起线程与实际 turn 的绑定，核对模型回读。"],
  antigravity: [
    "Antigravity",
    "没有原会话外部唤醒入口时，用 await_task_result 续等。若工具未直接列出，在内置 MCP 工具目录查找 synapse 对应工具。不要根据首屏工具列表推断未安装。",
  ],
  claude: ["Claude Code", "复用原生 session ID；在线插件缺失时选用分段等待。"],
  deepseek: [
    "DeepSeek Harness",
    "仅对目标会话选模型和推理等级，并在首条提示前完成选择。",
  ],
};
for (const [id, [name, guidance]] of Object.entries(clients)) {
  const file = new URL(id + "/SKILL.md", root);
  const rendered = template
    .replaceAll("{{client}}", name)
    .replace(
      "{{client_guidance}}",
      ["codex", "antigravity"].includes(id)
        ? guidance + "\n\n" + visible
        : guidance,
    );
  if (process.argv.includes("--write")) await writeFile(file, rendered);
  else if ((await readFile(file, "utf8")).replaceAll("\r\n", "\n") !== rendered)
    throw Error(id + " skill differs from the protocol template");
}
console.log(
  "Four independent Synapse skill templates match the common protocol.",
);
