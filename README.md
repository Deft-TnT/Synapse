# Synapse · 思脉

Windows 桌面上的本地 Agent 监控与跨客户端协作工具。系统进程、快捷方式和托盘使用英文 **Synapse**，应用内和安装向导显示 **Synapse · 思脉**。支持 Antigravity、Codex、DeepSeek Harness 和 Claude Code。

**[v2.0.0](docs/releases/v2.0.0.md)** 在「协作任务」里先查本机旧答复，再决定是否需要新的模型调用。按项目查看进展、核对每一轮的输入与缓存、设定每日用量提醒。新版悬浮条在切换客户端时固定图标位置，详情随屏幕边缘调整展开方向。

- **查本机记录** 不调用模型。相同项目、客户端和问题已有答复时可直接复用。
- **只问一端** 在指定目录向 Codex、反重力或已接通插件的 DeepSeek Harness 发送只读问题。三个客户端都可直接返回原生答复，无需另一个模型代为转述。
- **两端复核** 需要明确确认，两端分别作答。新问题默认开新对话，只有选择续问时才带入原会话上下文。

<p align="center">
  <img src="docs/screenshots/synapse-v2-tokens.png" width="62%" alt="工作台按项目核对输入、缓存读取与输出" />
  <img src="docs/screenshots/synapse-v2-strip-dark-150.png" width="33%" alt="悬浮条向上展开，显示两项活动和额度" />
</p>

上图为组件测试的演示数据。[实测用量与验收范围](docs/功能测试与验收报告.md)记录了真实客户端、隔离插件测试和模拟测试的差别。请以客户端实际用量为准。

Antigravity 和 Codex 在同一个本地文件夹里接力。自动派发前先核对执行端项目和目录。需要在指定的桌面对话里看见执行过程时，勾选「在指定对话接收」，再到目标对话领取只读任务。

在监控面板按 `Ctrl+K` 搜索，点项目名聚焦当前目录，点词元数看每轮用量。展开「协作任务」可核对工作目录、执行端项目与会话编号。反重力命令行对话可在本轮结束后点「打开原对话」从终端继续。

## 快速开始

1. 从 [GitHub Releases](https://github.com/Deft-TnT/Synapse/releases/latest) 下载 Windows x64 安装包并运行。「设置 → 关于与软件更新」可检查新版、查看说明并安装签名更新。
2. 在「设置」启用要监控的客户端。只看普通任务无需安装协作 Skill。要交接任务，开启「协作投递服务」，并分别为发起端、执行端安装 Skill/MCP。重载客户端，在设置中检查最近连接。
3. 想省去一次中转，按 `Ctrl+2` →「选择处理方式」→「只问一端」。选项目目录和客户端，检查环境，核实模型后点「发送一次」。选择 DeepSeek Harness 时还要安装会话插件并重载该端。
4. 需要改代码或独立审计时，在开发客户端输入「让 Codex 修改当前项目的导入校验，再请反重力独立审计本轮改动」，或显式调用 `/synapse` 后说明目标和验收条件。存在多个候选会话时确认原会话。
5. 在「协作任务」查看执行回执、模型证据、专属 Diff 和审计结论。显示运行中时用同一 Task ID 续等。需要接着上一轮改动时，请让发起端使用 `continue_task_id` 续接原执行会话。本轮单独生成 Task ID 和 Diff。

[安装与使用](docs/安装与使用.md) · [架构与状态机](docs/架构与维护.md) · [功能测试与验收报告](docs/功能测试与验收报告.md) · [四端能力矩阵](docs/四端能力矩阵与模块改造映射报告.md)

[v2.0.0 版本说明](docs/releases/v2.0.0.md) · [v1.1.2 版本说明](docs/releases/v1.1.2.md) · [v1.1.1 版本说明](docs/releases/v1.1.1.md) · [v1.1.0 版本说明](docs/releases/v1.1.0.md) · [v1.0.1 版本说明](docs/releases/v1.0.1.md) · [GitHub 上传与在线更新发布指南](docs/发布与更新指南.md)

## 本地开发

依赖 Node、仓库 packageManager 指定的 pnpm、Rust、Bun，以及 MSVC x64 构建工具、Windows SDK 和 WebView2。推荐沿用已验证的工具版本与缓存设置。[Windows 构建环境](PROGRESS.md)

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm lint
pnpm test
node src/apps/desktop/tests/synapse-components.mjs
pnpm run build:windows --bundle
```

Windows 安装程序生成于 Cargo target 下的 `release/bundle/nsis`。安装包包含桌面程序及引擎、MCP 辅助程序。可用 `Ctrl+1/2/3` 切换页面，`Ctrl+R` 刷新，`Ctrl+Shift+T` 切换主题。托盘菜单可重开主界面、开关悬浮条或检查更新。

## Contributors

Synapse · 思脉的重构由 [Deft-TnT](https://github.com/Deft-TnT) 与 Codex 共同完成。

[Apache 2.0 许可证](LICENSE) · [图标资源许可](src/packages/hud/src/assets/LobeIcons-LICENSE.txt)

本项目基于 [jazzenchen/agent-hud-open](https://github.com/jazzenchen/agent-hud-open/tree/2be0262a606002d0736e8f120f572d77e6c92a7a) 开发。
