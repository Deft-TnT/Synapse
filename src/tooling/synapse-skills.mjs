import { readFile, writeFile } from "node:fs/promises";
const root = new URL("../crates/collaboration/skill/", import.meta.url);
const template = (await readFile(new URL("SKILL.md", root), "utf8")).replaceAll(
  "\r\n",
  "\n",
);
const clients = {
  codex: ["Codex", "保持发起线程与实际 turn 的绑定，核对模型回读。"],
  antigravity: [
    "Antigravity",
    "没有原会话外部唤醒入口时，用 await_task_result 续等。",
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
    .replace("{{client_guidance}}", guidance);
  if (process.argv.includes("--write")) await writeFile(file, rendered);
  else if ((await readFile(file, "utf8")).replaceAll("\r\n", "\n") !== rendered)
    throw Error(id + " skill differs from the protocol template");
}
console.log(
  "Four independent Synapse skill templates match the common protocol.",
);
