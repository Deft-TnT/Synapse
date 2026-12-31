# Synapse · 思脉 开发进度

更新于 2027-01-01（北京时间）。v2.0.0 基于 `91037fc`，公开交付分支为 `main`。早期分阶段验收记录保留在下方。

| 阶段 | 工作项 | 状态 |
| --- | --- | --- |
| P0 | 固化规格、取得源码、保留基准、建立开发分支、Windows 构建、四端矩阵与实施验收计划 | 已交付，保留真实联测缺口 |
| P1 | 注册与裁剪、品牌图标、主界面和主题 | 已完成 |
| P2 | 默认交接模型、推理等级、项目与原生会话控制 | 已实施；Codex 部分真机验证，其余边界见矩阵 |
| P3 | MCP、分层 Skill、续等和 12 条方向 | 已实施；12 向模拟与 MCP stdio 集成通过 |
| P4 | 状态机、基线 Diff、审计及授权修复 | 已实施；Git/非 Git 隔离、审计、去重与修复上限通过 |
| P5 | 悬浮条、窗口导航与通知 | 已完成 |
| P6 | 并发、恢复、隐私与性能 | 已实施，Windows 单机采样完成 |
| P7 | 真机闭环、安装包与使用文档 | x64 安装包和文档已交付；12 条真机路径待环境 |


## Synapse · 思脉 v2.0.0（2027-01-01）

- 工作台新增「离开后」「按项目」「用量」「全部记录」。本机回查不启动模型。单端默认低思考，双端需确认，不互传答案。重放同一请求不会再次执行，重问已回答的问题需要确认。用量分列缓存与输出，可选每日提醒和夜间合并通知。
- Codex、反重力、DeepSeek Harness 在同一测试目录实测得到 `PEAR-57`。DSH 适配 0.4 的环境主目录、模型目录、会话选择和工具发现。工作台只读问答通过原生事件返回，实际短问答由 67,741 降至 15,739 词元。含缓存，单次样本不代表套餐扣费比例。普通委派保留 MCP 报告。DSH 冷启动阶段的空目录会按 5 秒至 60 秒的间隔退避重试，获取有效目录后恢复 10 分钟缓存。
- 悬浮条支持贴边定向展开、跨图标平滑切换、移入宽限、键盘退出及减少动态效果。按文件夹名显示项目，去掉自动生成的会话标题前缀。真实桌面与 Edge 组件均做过操作检查。Windows 锁屏或状态未知时在队列中移除通知标题和项目目录，解锁后不恢复已隐藏内容。
- Windows x64 本地完成 NSIS 覆盖安装，三个程序文件均已核对。DSH 冷启动首次上报空目录后 15 秒自动恢复 4 个模型条目，MCP 与按需 Skill 保留。原有配置与审批规则核对无差异。类型、规范、文件大小和 Clippy 通过。Rust 1,662 项通过、4 项忽略，Node 417 项通过，桌面组件 12 组通过。详见[验收报告](docs/功能测试与验收报告.md)和[版本说明](docs/releases/v2.0.0.md)。签名安装包、校验清单和更新清单由[发布流程](https://github.com/Deft-TnT/Synapse/releases/tag/v2.0.0)提供。

## Synapse · 思脉 v1.1.2 精简回传（2026-12-31）

- 只读、无需审计的首轮问题可以只提交答案及实际存在的证据。执行端收到状态回执，发起端收到有效结论。按需 Skill 增加简版身份核对。开发、审计和修复继续检查完整报告。异步送达回执按轮次核对，禁止迟到回执覆盖已读结果。
- 实机低强度验证中，反重力没有手工提供项目路径和会话编号，Codex 仍在正确项目执行并回传 `JUNO-57`。同题两次真实交接的四段消息按统一编码估算由 2,966 降到 444 个词元。计量口径和整轮统计见[验收报告](docs/功能测试与验收报告.md)，不能据此预测套餐费用。
- Windows 短路径导致的测试失败已在 `1f8a832` 修复，复测的 Windows desktop 与跨平台 CI 通过。将 Bun 版本固定到本机已验证的 1.4.5，保持原有更新公钥和地址。
- 最终本地回归通过 1,651 项 Rust（主工作区 1,617，ACP 34），保留 4 项有环境前提的忽略测试。Node 通过 396 项（284 + 71 + 8 + 33），无跳过。8 组模拟桌面测试及 TypeScript、格式、Clippy、文件大小、平台与包边界、四份 Skill 一致性检查通过。

## Synapse · 思脉 v1.1.1 同目录接力（2026-12-31）

- 反重力和 Codex 自动派发前，先核对原生会话、宿主根目录、发起目录及执行端项目。按规范路径串行登记，等待首次信任确认。目标项目、目录或续接线程不匹配时不发送任务正文。不会复制工作区。
- 修正了反重力桌面会话尚未进入索引时无法认领、Codex 原生线程过早打开导致侧栏未归组、无根目录时显式路径可覆盖未索引 Codex 会话目录三处问题。自动打开由用户独立控制。
- 双端接力新增「在指定对话接收」。仅同项目的原生对话能领取只读交接，5 分钟有效。保留续接、专属基线及幂等回传。任务页提供项目路径、执行端回执、原对话入口和领取指令。
- 本机真实低强度验证包括双向自动派发、双向指定原生对话领取、反重力桌面接收及主动派发、Codex 自动归组。反重力终端对话与桌面记录可见性有差异。详见[功能测试与验收报告](docs/功能测试与验收报告.md)。
- Rust 主工作区通过 1,614 项，ACP 通过 34 项，保留 4 项依赖外部环境的忽略测试。Node 通过 390 项（284 + 65 + 8 + 33），无跳过。8 组模拟桌面组件测试和 18 项打包程序会话绑定检查通过。类型、格式、Clippy、平台和包边界、333 行上限、四份 Skill 同源校验通过。
- Windows x64 本地验收包 53,981,672 字节，SHA-256 为 `0798e2f01fe2860fe595556e067643db4aa074e7b4f3ac5353932764238a4c6c`。已校验 NSIS 内容、三份二进制和便携压缩包。GitHub 正式版由标签独立构建并签名，公开下载时应使用 Release 附带的校验清单。

## Synapse · 思脉 v1.1.0 本机验收版（2026-12-31）

### 使用上的变化

- 对照 [Agent HUD 后续版本](https://github.com/jazzenchen/agent-hud-open/tree/8233378d57646f47e30fd1f9a8921a110e684d66) 补齐会话优先级、项目聚焦、用量和上下文提示。收件箱支持 `Ctrl+K`，分轮用量图支持键盘和峰值跳转。请求统计时不加载对话正文。
- 新增反重力与 Codex 的只读交接单、低档模型选择、原任务续接、待处理筛选和分轮结论。交接单由用户确认后在原会话发送。回传按需展开，结论可单独复制，失败和跳过的测试、风险及审计意见单独列出。任务列表在数据变化时才重新拉取，隐藏页面只接收计数。
- Windows 支持指定官方 agy 路径、手动读取周期额度和 CLI 流式会话。CLI 发送前校验目录、会话与模型。Codex 只读任务保留原生沙箱，对显式设置优先。结束后主动释放自有线程，遇到明确的写入占用时说明尚未发送。没有占用其他线程、降低沙箱权限或自动重发。

### 验收依据

- `pnpm check`、`pnpm lint` 和 `pnpm test` 通过。Rust 1,645 项通过、4 项环境忽略，Node 373 项通过、0 跳过，另有 6 组 Edge 组件用例通过。包括 12 条有向模拟路径、三组真实 stdio 和 SQLite 配模拟客户端、16 种悬浮图标组合、主题同步及 800 像素窄窗。
- 真实双端通过官方 agy 1.6.7 与 Codex 桌面版附带的 app-server，分别用 `gemini-helium-low / low`、`gpt-6.3-astra / low`。在隔离的中文路径项目中，反重力发给 Codex 得到 `CYAN-38 → CYAN-43`，反向得到 `MINT-36 → MINT-38`。4 次回传均为 `COMPLETED` 和 `VERIFIED`，同方向续接保留两端原生会话，四个独立任务均无文件变更。另验过反重力回传权限不足、Codex 线程占用并释放、真实目录及官方额度读取。详见[验收报告](docs/功能测试与验收报告.md)。
- 先在打包版本进行真实交接，然后优化结果展示。最终安装包的 MCP 和引擎与联测文件逐字节一致。解出最终主程序复看两组真实报告，测试主窗与悬浮条的进程树工作集为 509.3 MiB。收起主窗保留悬浮条后为 422.1 MiB，WebView2 进程从 7 个减为 6 个，再次打开恢复原页面及待处理数量。工作集为单机快照，各进程求和包含共享页。
- 本轮没有使用反重力的私有桌面接口，没有对 Claude Code 或 DeepSeek Harness 发起真实模型任务。未改现用客户端的长期授权，也未覆盖安装、发布标签或更新线上版本。临时测试 MCP 凭证已撤销。

### Windows x64 交付

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Synapse_1.1.0_x64-setup.exe` | 53,952,374 | `14084b2e3e212719dad17876db809bfe76fed3d144ae523557a4cc04cc2ee05f` |
| `Synapse_1.1.0_x64-portable.zip` | 69,679,215 | `c25a26f663e0390c4c7584d957b64cf06b5f3ca9f3f080e7e3d045c4068269a0` |
| `Synapse.exe` | 29,989,376 | `05c7bc12376d3672586b4472161209b78391a6d991d60dd75f2d5610982f4149` |
| `agent-hud-engine.exe` | 17,077,760 | `2c72eee5a27966e228aabc29c95277e04dbb64875347e33d8602fafa31bc1fb8` |
| `agent-hud-mcp.exe` | 115,848,704 | `8dc4f556f5190c37fa9379f7f72e25e9995ba830ec632dedfda572a3a6bb62f2` |

本地 NSIS 版本元数据为 1.1.0。已解包校验，便携压缩包中三个程序与安装包一致。未加 Windows 代码签名，未生成在线更新签名。保留现有发布仓库与更新公钥。说明见 [v1.1.0 版本说明](docs/releases/v1.1.0.md)。

## Synapse · 思脉 v1.0.1（2026-12-04）

- 「协作投递服务」新增默认关闭的「派发后自动打开执行会话」，全局值保存在 `collaboration.sqlite` 的 `prefs._global`。派发或续接的原生回执提交后，打开请求核对发起会话、项目、目标端与原生会话 ID。Codex 可直接定位尚未进入索引的新线程，其他客户端刷新并确认可用的原生入口后打开。打开失败不改变任务状态。
- 续接时，本次显式模型与推理等级优先，其次取最新交接设置。同一模型可继承上轮推理等级，换模型时不继承上轮等级。Codex 在 `turn/start` 应用续接参数，原生身份与目录仍严格核对；回传时使用当轮 rollout 核验。
- Windows 已登录 Codex CLI `0.173.0-alpha.4.1` 实测通过。生产适配器对线程 `01a23ef1-d019-7c31-8991-385ccaf211f7` 先执行 `gpt-6.2-astra / xhigh`，再以同线程 ID 续接 `gpt-6.2-sol / low`。两个原生 turn 均完成，真实助手输出与 `turn_context` 按 turn ID 对齐，校验均为 `VERIFIED`。独立原生协议探针确认 `thread/resume` 可返回上一轮设置。Claude Code、官方 agy CLI、DeepSeek Harness 的续接传参由自动化覆盖。
- 「思脉星轨 · 四端汇流」随主窗可见开始播放，常规约 1.95 秒，减少动态模式 350 毫秒，可跳过或在关于页重播。前端 JS 与 CSS 打包合计增加约 8.7 KB，品牌图复用原有 128px 资源。Playwright 验证可见时序、跳过、重播、减少动态模式和开关持久化。Windows 实窗覆盖冷启动显示、托盘重建不重播、开关默认关闭和重建后的持久化。
- Rust 1,639 项通过、4 项默认忽略。Node 343 项通过、1 项跳过。全量验证、TypeScript、文件规范与严格 Clippy 通过。真实 MCP stdio 结合模拟客户端的集成测试覆盖自动打开失败后正常回传。
- 本机签名 NSIS 为 `D:\CodexData\Artifacts\Synapse-Final\v1.0.1\Synapse_1.0.1_x64-setup.exe`，共 54,033,035 字节，SHA-256 为 `3a6e6a7cb5c1ee9ee4f4650e104ad6cde9dac4db66369be8f5818c90bda6df8a`。便携版、签名、校验表同存于 `v1.0.1` 子目录。[v1.0.1 发版说明](docs/releases/v1.0.1.md)
- GitHub Actions 从 `be7c3dea` 的 `v1.0.1` 标签构建并发布 Windows x64 安装包，共 54,007,790 字节，公开 SHA-256 为 `d2b985039b78b84a24c2a7d3afac725b079d56d9b5f5cb10895956a48469e395`。下载后复核了版本元数据、公开校验清单与现有 Ed25519 公钥签名。交付目录根同步了公开安装包与更新清单。
- 隔离运行的 v1.0.0 实窗发现 v1.0.1 并显示更新按钮，v1.0.1 实窗确认当前已是最新版。覆盖安装与自动重启未在本轮执行。[v1.0.1 公开发布](https://github.com/Deft-TnT/Synapse/releases/tag/v1.0.1) · [GitHub Actions](https://github.com/Deft-TnT/Synapse/actions/runs/47262794941)

## Synapse · 思脉 v1.0.0（2026-12-04）

- 正式版 Windows x64 NSIS 与 Release 便携文件存放在 `D:\CodexData\Artifacts\Synapse-Final`。本机签名安装包 SHA-256 为 `e130b31067eeb01a2720968e80df39de48f907e7d33691cca0301915080e31aa`，签名与公钥校验通过。GitHub Actions 从相同发布标签构建公开安装包，并生成公开附件的独立校验值。
- 与本机存档的 v0.3.1 比较，主程序从 42,638,848 降至 30,511,616 字节，Rust 引擎从 23,732,224 降至 17,482,752 字节，MCP 从 116,248,576 降至 115,838,976 字节。v0.3.1 公开安装包为 60,343,958 字节，本机 v1.0.0 安装包为 54,022,824 字节。签名安装包实测 Windows 产品与文件版本均为 1.0.0。四端从未依赖 ACP 投递，Windows 安装资源移除了该辅助程序。前端品牌 PNG 从 781,489 降至 22,874 字节。
- 同机冷启动对比表采用隔离配置、15 秒预热、各取 5 个进程树工作集样本的中位数。前台主窗加悬浮条从 522.95 降至 459.43 MiB，收起至托盘加悬浮条从 542.97 降至 398.74 MiB。工作集按进程相加，可能包含共享页。P7 历史短采样为 551.8 MiB，保留作参考。
- MCP 真实便携二进制的 `tools/list` 两版均为 14 个核心工具。工具 JSON 由 10,816 降至 10,050 字节，说明文字由 536 降至 383 字节。旧 HUD 工具继续只在上游模式注册。工具 JSON 是可复验的上下文规模指标。
- 只读且免审任务可省略四个字段，返回生成的消息 ID 供幂等重试。默认单段等待 20 秒，最大 25 秒。续接须绑定原发起会话、原项目与同一目标，获得独立 Task ID 和派发基线；旧执行轮次的文件不会进入本轮 Diff。
- 全量 Rust 1,637 项通过，默认忽略 4 项；高权限目录所有权回归单独执行通过，合计 1,638 项通过，3 项仍忽略。Node 342 项通过、1 项跳过。TypeScript、格式、模块边界、文件行数、Rust 检查和严格 Clippy 通过。真实 stdio + SQLite 结合模拟客户端覆盖派发、回传和续等，四端原生模型执行续接仍按客户端授权与可用环境分级。
- Windows 原生窗口验证了 16 种悬浮条组合、禁用即释放、主窗卸载与重开、通知按需创建并在队列清空后释放，通知无抢焦点。Edge 组件验证主题联动、中文额度、固定标题栏、快捷键和通知队列。协作状态用测试数据验证渲染。
- 已保存上一版安装包、签名、校验清单及便携文件。公钥与更新源沿用原值。[v1.0.0 发版说明](docs/releases/v1.0.0.md) · [Windows 窗口复测](src/apps/desktop/tests/synapse-windows.ps1) · [在线更新发布指南](docs/发布与更新指南.md)

- GitHub Actions 从 `8944cdba` 的 `v1.0.0` 标签构建并发布正式版，流水线成功。公开 NSIS 安装包为 53,992,252 字节，比 v0.3.1 减少 6,351,706 字节（10.53%）。回下载的 SHA-256 为 `322432ea8b7c9e1cd581224adf54e2d904053339bf025cefc8568b3de40a1764`，与公开校验清单一致，Ed25519 签名通过原公钥校验。交付目录根的安装包、签名、更新清单与 SHA-256 清单已同步到公开版本，本机编译的签名包保存在验收存档。
- 使用隔离配置打开 v0.3.1，设置页发现 v1.0.0 并显示更新按钮。打开 v1.0.0，设置页确认当前已是最新版本。真实安装覆盖及自动重启尚未在独立 Windows 用户下执行。发布资源：[v1.0.0](https://github.com/Deft-TnT/Synapse/releases/tag/v1.0.0) · [GitHub Actions](https://github.com/Deft-TnT/Synapse/actions/runs/47168310217)。

## Synapse · 思脉 v0.3.1（2026-12-03 至 12-04）

- Codex 无头执行收到带 Codex 工具审批标记的 Synapse MCP 表单时，校验本机安装命令、当前线程与工具白名单，允许本次调用。Shell、文件写入和权限升级申请维持拒绝。运行中记录拒绝事件，等 turn 完结才处理未回传状态。Rust 派发与修订提示内置完整 `submit_result` 结构。
- 使用连接与任务专属的 token 持有委派身份。宿主提供确切会话身份时，可从任务存储恢复已验证的项目。工具参数大小写、Windows 长路径前缀及续等 token 不制造新的消息身份。DeepSeek 插件使用原始工具参数匹配宿主会话。
- Codex 使用真实项目目录枚举、创建、匹配与关联 RPC。Windows `0.173.0-alpha.4.1` 的隔离实测在全新中文目录建立项目及线程，另开 App Server 仍可读回项目 ID、目录与标题。使用本地模拟模型触发该二进制的实际 MCP 审批，回传工具被实际调用。旧版本在项目 RPC 缺失时保留按目录建线程和标题支持。
- DeepSeek Harness 由经鉴权的持久任务派发入口启动，读取已保留的项目、模型和回传契约。正常的历史目录校验仍用于通用投递工具。Rust、插件与 stdio 回归夹具复现新目录开会话、等待插件、拒绝和回传。本机未检测到运行环境，真实插件会话和侧栏项目注册待验。
- 本地 Windows x64 Release 与 NSIS 构建通过，安装程序和主程序版本资源为 0.3.1。Rust 1,634 项常规测试通过，另有高权限目录所有权自愈回归通过，共 1,635 项通过、3 项仍忽略。Node 339 项通过、1 项跳过。TypeScript、格式、架构边界、文件规范与 Clippy 通过。本地签名校验通过，安装包 SHA-256 为 `3b553bd829513ba652cc2550c642746ee34fc024bfc42caf5b0248f0b3835928`。
- 公开发布标签指向 `097cfbf5`。GitHub Actions 已上传安装包、更新签名、校验值与更新清单，回读公开安装包的 SHA-256 为 `1cc27a70b8def407ee3d9bb8d33bc0a76a1f460c7c433d62c83008fab1cb9b46`。Tauri 更新签名校验通过，v0.3.0 实窗可发现 v0.3.1，v0.3.1 实窗显示已是最新版。发布当次构建的后置清理阶段被取消，签名上传步骤已成功。
- Windows 托管回归首次发现 Harness 测试夹具以运行器原始临时路径绕过了正常的路径规范化。主分支夹具改从正常入口取得的规范化项目路径，同一用例在带 `..\` 的本机临时目录下复测通过。此修订只有测试和进度记录，公开签名包来自发布标签的产品源码。[v0.3.1 Release](https://github.com/Deft-TnT/Synapse/releases/tag/v0.3.1) · [四端能力矩阵](docs/四端能力矩阵与模块改造映射报告.md)

## Synapse · 思脉 v0.3.0（2026-12-03）

公开首个提交和发布标签指向 `3fdb4c6a`。GitHub 已将该提交的共同作者关联为 Deft-TnT 和 Codex。正式安装包的校验值随 GitHub Release 附件 `SHA256SUMS.txt` 发布。GitHub Actions 成功发布后已从公开下载地址回读安装包，并以应用内公钥验证附件。公开包 SHA-256 为 `2f822de42f40b2eba2024421120b44beef0ce175d9f88c59f31ca90a5f000cde`，Windows 实窗通过线上更新源确认“当前已是最新版本”。Windows CI 与跨平台 CI 均通过。本机独立构建的签名安装包 SHA-256 为 `7de59e4ed6c79318d25a73aa78e7b1bdb692867be7ff41ea4d066b50ba48c195`。发布工具已实测拒绝改动一个字节的安装包。

- Antigravity 在 MCP roots、有效本地工作目录或显式 `project_path` 上绑定调用。已验证身份的新对话可通过 `wait_mode: "await"` 派发，未入索引时返回连接与任务专属的 `binding_token`。有冲突时显示候选会话；代码与审计报告仍按原 Task ID 和角色校验。四端 Skill 附派发、续等与回传速查。
- 实际 Windows Codex CLI 在隔离配置和全新中文空目录运行 `thread/start`，返回新 ID 并回报同一目录。两个真实 MCP stdio 连接与 Rust SQLite 的集成测试使用模拟 Antigravity、Codex app-server 或 Harness，覆盖未索引发起、首次 turn、回传、审计与排队。真实登录 Antigravity 发起并消耗模型额度的全程仍待验证。
- Synapse 注册入口只列出协作工具。模型查询指向当前实例的数据目录，区分缺少 agy、协作服务关闭、服务不可达及 Harness 插件未运行。监控卡和筛选器跟随后台监控设置；四个悬浮图标仍各自独立。
- 正式更新源为 `Deft-TnT/Synapse` 的 GitHub Releases，主窗口支持静默检查、版本与说明、进度、签名验证、安装和重启。安装程序沿用 NSIS 按安装路径清理辅助进程的逻辑。安装包附 Ed25519 更新签名，首次安装的 PE 尚无 Authenticode 发布者签名。私钥位于工作区外，GitHub Actions 通过仓库 Secrets 签名。公开仓库沿用原 Apache 2.0 许可证。
- Windows 全量回归中 Rust 1,631 项通过，另行执行高权限 ACL 用例通过，合计 1,632 个不同用例通过，仍有 3 项默认忽略。Node 335 项通过，1 项跳过。已验证 TypeScript、格式、模块边界、文件行数、Clippy 和 x64 NSIS 签名打包。发布清单和每一份安装包的 SHA-256 随对应构建提供。[发布与更新指南](docs/发布与更新指南.md) · [v0.3.0 发布附件](https://github.com/Deft-TnT/Synapse/releases/tag/v0.3.0)

## Synapse · 思脉 v0.2.0（2026-12-03）

Windows x64 安装包位于 `D:\CodexData\Artifacts\Synapse-Final\Synapse_0.2.0_x64-setup.exe`，大小为 60,098,177 字节，SHA-256 为 `0f87003622841a65172eb06285fc60f3b54df241c8588ade36343160d8d58380`。同目录的 `portable\` 包含主程序和三个辅助程序，五个交付文件均已按 `SHA256SUMS.txt` 回读核验。上一版安装包、便携资源和清单已保存在 `v0.1.0\`。

- **配置兼容。** Skill/MCP 的 JSON 读取统一处理零字节、纯空白和 UTF-8 BOM。空内容初始化为对象，已有配置按键合并。自动化覆盖安装、检查、更新和卸载，验证相邻服务保留、非空损坏文件原样保留。
- **账号与额度。** Codex 优先使用本机 app-server 的当前账号，日志回退仅取最近活跃会话。客户端提供用户名或邮箱时显示在卡片上。主面板和悬浮详情共用同一筛选逻辑，每个周期保留最新有效读数，只显示可用的 5 小时与周额度，DeepSeek Harness 继续显示余额。
- **自动更新。** 在「设置 → 额度更新」选择 1、3、5 或 10 分钟，默认 3 分钟。后台同时检查重置时间，执行最短请求间隔和失败退避，尊重服务端指定的重试时间。倒计时在界面本地更新。仅有本地日志且额度已到期时，界面提示下次对话后同步。
- **Antigravity。** 设置页可接入或断开官方 agy CLI 状态行，Windows 通过标准输入接收回调。仅安装桌面端时，监控卡展示接入说明。已有自定义状态行会保留；可执行路径含 `%` 或 `!` 时，设置页提示路径兼容限制。[官方状态行说明](https://antigravity.google/docs/cli-statusline)
- **自动化与规范。** 全量回归通过，Rust 常规运行 1,631 项通过、4 项默认忽略，其中高权限 ACL 测试另行执行通过，共 1,632 个不同测试通过，3 项仍忽略。Node 328 项通过、1 项跳过。TypeScript、格式、模块边界、文件行数、Rust 检查和 Clippy 通过。一次并行回归在 Windows 子进程管道超时用例处停滞，该用例独立运行通过，随后限制 Rust 测试并发为 4 的全量回归通过。
- **Windows 实测。** 安装包、包内主程序和便携主程序的版本资源均为 0.2.0。在隔离用户配置下启动最终包内主程序，顶栏与「设置 → 关于」均显示 v0.2.0。通过实际设置页接入回调，用模拟的官方格式数据驱动 Windows 命令，监控卡自动显示测试账号与 75% 周额度，断开后原配置恢复。高权限下普通启动、演示启动、已有当前用户目录、实例冲突与外部所有者拒绝五项均符合预期。管理员所有的目录修复为当前用户所有，两种拒绝弹窗均显示 Synapse 品牌。
- **交付与待验环境。** Windows 版本资源中的产品名分别为安装包「Synapse · 思脉」和主程序「Synapse」。安装包尚无 Authenticode 签名。agy 已登录真实会话的上报、四端真实账号切换和独立普通用户 Medium 令牌冷启动仍待实测。本版的回调输入、账号切换及日志边界由测试数据覆盖。构建日志、实窗记录和回归统计保存在交付目录的 `verification\v0.2.0\`。

## Windows 管理员启动修复（2026-12-03，历史记录）

修复基于 `f614a679`。Windows x64 NSIS 安装包继续使用版本 `0.1.0`。新包为 `D:\CodexData\Artifacts\Synapse-Final\Synapse_0.1.0_x64-setup.exe`，60,064,090 字节，SHA-256 为 `17c2b0a6787f17caaaacbd36f65811db11a1a963da51e110822c87878dfb6e0d`。同目录的 `portable` 含主程序和三个辅助程序，`SHA256SUMS.txt` 与 `verification\SHA256SUMS.txt` 列出五个文件。

- 普通启动与 `--demo` 均在构建首个 WebView 前保护数据目录。显式数据目录也用于 WebView2。账户缓存、演示运行目录与协作 SQLite 使用同一安全入口。
- 当进程具备 High 或更高完整性，令牌默认所有者和目录所有者又均为内置 Administrators 组时，一次 Windows 安全描述符更新即写入当前用户所有权与受保护 DACL，随后复核所有者和权限。仅当前用户与 SYSTEM 获得可继承的完全控制。其他所有者、目录连接和符号链接均被拒绝。保留原有临时 IPC 收件箱隔离规则，历史待处理消息不会被当作本用户的新消息。
- 在 D 盘隔离配置中启动从最终 NSIS 解出的实际主程序。普通启动与 `--demo` 都从 Administrators 所有的既有目录进入主界面，“设置”控件可用，WebView2 在已保护的数据目录下初始化，预置文件保留。用户 SID 已拥有的目录也正常启动。对 SYSTEM 所有的目录，标题为“Synapse · 思脉 无法启动”，安全描述符保持原值。单实例锁被占用且无法交接时，标题为“Synapse · 思脉 已在运行”。两种弹窗的正文均已核查。
- `pnpm test` 中 Rust 1,627 项通过、4 项默认忽略。其中要求高权限的回归另行显式执行通过，合计 1,628 个不同的 Rust 测试通过，仍有 3 项忽略。Node 327 项通过、1 项跳过。格式、TypeScript、模块边界、文件行数、Rust 检查及 Clippy 严格模式均通过。安装包内三个辅助程序与便携发行资源的 SHA-256 逐一相同，两个主程序的字节差异仅为 Tauri 的 NSIS 类型标记。
- 真机令牌为 High Mandatory Level。当前用户 SID 已拥有目录的场景使用同一高权限令牌实测。独立普通用户的 Medium 令牌登录验证尚待执行。复测脚本可运行于这两类账户，见 [Windows 启动验收脚本](src/apps/desktop/tests/windows-startup-acl.ps1)。本轮运行记录位于 `D:\CodexData\Artifacts\Synapse-Final\verification\windows-startup-fix`，下节保存前一版 P7 的安装与验收记录。

## P6、P7 最终交付（2026-12-02 至 12-03，历史记录）

根规格与下载目录最新文件逐字节一致，SHA-256 `d7de10d96fd30dc7a38ef8bc52c0114d34ada764b652660225fbf443f34389f7`。四端按需 Skill、自然语言／显式触发、按端自定义与归属保护、Rust 回传契约、项目 FIFO 排队、只读并发、重连去重及敏感字段遮蔽均已接入正常入口。几何布局、平台窗口操作与协作状态持久化按职责拆分。文件行数门禁通过。

完整验证为 Rust **1,626 项通过、3 项忽略**，Node **327 项通过、1 项跳过**。Edge 组件和安装后 Windows 实窗另行遍历 16 种图标组合。发行包采用当前用户 NSIS，Windows 可执行程序、快捷方式及托盘使用 Synapse，向导标题为 Synapse · 思脉。验收安装已用自身卸载程序清理，发行包与日志保留。四端完整真机闭环、外部插件唤醒及跨物理显示器项目按条件待验。

- [安装与使用](docs/安装与使用.md) · [技术架构、修改映射与回退](docs/架构与维护.md) · [逐项功能测试与验收报告](docs/功能测试与验收报告.md) · [四端能力矩阵](docs/四端能力矩阵与模块改造映射报告.md)
- 安装包 60,071,895 字节，SHA-256 `c800275318e36c7d1cf6f98e977a8520d1bebcbbedf43cb117f591f09ee47567`。安装程序 `D:\CodexData\Artifacts\Synapse-Final\Synapse_0.1.0_x64-setup.exe`；便携版位于同目录 `portable`，请保留 resources；构建日志、校验值、进程采样和安装记录位于 `verification`。

## P2、P3、P4 交付（历史记录）（2026-12-02）

- **模型与身份**　每端可保存交接默认模型与 effort。派发前检查所选端的模型目录和参数，记录请求与受理；有执行证据才标记 VERIFIED。证据不一致时失败，明确指定但缺少证据时保留报告并暂停验收。身份根据安装凭证、宿主会话信息、工作区与活动时间确定；多个候选须确认。详见[本轮四端矩阵](docs/四端能力矩阵与模块改造映射报告.md)。
- **全局工具与 Skill**　MCP 服务名 `synapse`。设置页支持安装、更新／修复、卸载与连接检查，分别显示配置匹配和最近握手时间；变更前备份并核对归属。四个客户端共用一份 Skill，6 行描述头包含触发条件与中英文别名，详细规则按需读取。[Skill 源模板](src/crates/collaboration/skill/SKILL.md)
- **协作与审计**　SQLite 保存任务、参与会话、链式父子关系、消息和状态记录。await 最长 8 秒后可持原 Task ID 续等；在线插件可定向异步回传。入队、开发报告和整体审计分开确认。独立审计按 Skill 在绑定的审计会话中只读核对代码，并提交证据和结论。服务会复算快照，工作树自交付后发生变化时暂停；修复默认关闭，同时获得设置及任务授权后最多三轮。任务页和桌面通知显示阶段进展。[状态机](src/crates/collaboration/src/lib.rs) · [MCP 工具契约](src/apps/mcp/src/task-schemas.ts)
- **专属 Diff**　派发前和交付时用隔离索引及对象库保存 Git 工作树，并校验未跟踪文件；非 Git 目录比较排除构建产物的 SHA-256 清单。同一项目有无关协作任务占用基线时，派发会返回原因。快照本身不能辨别任务期间其他程序改写同一文件的作者。[快照实现](src/crates/collaboration/src/baseline.rs)

### 构建与测试

| 检查 | Windows 结果 |
| --- | --- |
| `pnpm run build:windows`（Release，无安装包）、`pnpm build`、`pnpm typecheck` | 全部通过。已构建桌面程序、引擎、MCP 和 ACP 辅助程序。 |
| `pnpm test` 的 Rust 部分 | 工作区 1,589 项通过，独立 ACP 34 项通过。3 项原有测试标为 ignored，其中两项要求已登录的 Antigravity，另一项需要特定 Windows ACL 条件。 |
| `pnpm test` 的 Node 部分 | 前端及共享包 261 项通过、1 项原有跳过；MCP 27、安装器 7、插件 32 项通过。合计 327 项通过，0 失败。 |
| 路由与状态机 | 4 × 3 个有向组合分别通过 Rust 状态机与 Node 模拟路由。测试覆盖含初始脏改动的 Git/非 Git 项目、同会话去重、审计后漂移、异步确认、链式交接、续等、无证据暂停、模型冲突和四端 Skill/MCP 幂等装卸。 |
| MCP 集成 | 两条 stdio 客户端连接同一个真实 Rust 引擎数据目录，经过 SQLite 保存任务与报告，模拟宿主负责创建执行会话。从超时续等走到变更审计完成。另用真实 Release 入口 `Synapse.exe --mcp` 完成握手，核对服务名称和全部 14 个高级工具。 |
| Edge 组件回归 | 16 种悬浮图标组合、独立开关、任务去重、窗口导航、通知队列及三窗主题联动通过。 |
| 可选源码行数检查 | 基线 `29f54bff` 已有的 `src/crates/host/src/synapse.rs` 为 509 行（上限 333）；本轮新增或变更的文件均通过此项检查。 |

本机 Codex 已读取目录和默认值，创建并恢复了指定参数的探针会话。该探针没有产生可核实的助手输出；另一个已有会话的执行值由原生 rollout 实际核实。Claude Code 2.1.321 当前未登录，Antigravity 缺少授权上下文与 agy，DeepSeek Harness 未安装。12 个方向的真实客户端互通及两端插件的原会话唤醒均待真机验收。安装回归使用 D 盘隔离配置。已登录 Codex 的真机探针在客户端管理的 `C:\Users\Admin\.codex` 中留下原生会话记录。

本次 Windows 可执行文件与配套资源归档于 `D:\CodexData\Artifacts\Synapse-P2-P4`，测试、类型检查和构建日志见其 `verification` 子目录。P6、P7 等待后续指令。

## P1 与 P5 交付（历史记录）

- **存档与边界**。上游基准为 `2be0262a606002d0736e8f120f572d77e6c92a7a`。本轮先从下载目录同步规格，再存档 P0 文档。第 10.0 节与原文件逐字节相同。P2、P3、P4 保持待启动。
- **四端注册与采集**。原生发现、数据根目录、账户读取器、观察器和前端均使用 [四端注册表](src/packages/protocol/synapse-agents.json)。设置中的后台开关控制整个客户端族；悬浮图标选择保存在独立的桌面偏好中。只隐藏图标时，该端继续出现在主面板并接收完成通知。
- **监控与协作视图**。监控面板展示可观测的各端任务和账户读数，按 Agent、会话和执行轮次去重，保留同端其他正在执行的任务。缺少额度、刷新时间、耗时或可验证状态时显示“暂不可用”。协作任务页按交接链展示已有的本地消息回执，支持筛选及打开来源或执行会话。回执不证明审计完成；审计报告、Diff 和定向取消依赖后续协议。
- **外观与 Windows 集成**。系统窗口、进程、任务栏入口和托盘用 `Synapse`；设置关于区、品牌头和安装向导用 `Synapse · 思脉`。五份原始图标与下载目录逐一核对，应用使用多尺寸 ICO 与圆角 PNG，托盘使用透明 PNG。主窗、悬浮条（含详情）和通知使用同一套语义颜色、等宽数字与有版本的桌面偏好。关闭主窗可从托盘重新打开；全取消时托盘可恢复悬浮条。
- **悬浮与通知**。悬浮宽度根据选中图标计算，工作区坐标用物理像素持久化，布局按目标显示器 DPI 换算。鼠标离开时延迟折叠，运行高亮和数字角标按该端当前任务计算。完成事件与会话终态合并去重，独立通知窗逐条显示并自动关闭。客户端导航优先使用本地入口；可在设置中填写本机程序或 Windows 终端快捷方式。降级到日志或仅能激活客户端时提供反馈。

### Windows 验证

| 验证 | 实际结果 |
| --- | --- |
| 冻结锁文件依赖、工作区 TypeScript 类型检查、Windows x64 Release 和 NSIS 构建 | 通过，产出 `Synapse.exe` 和 `Synapse_0.1.0_x64-setup.exe` |
| Node 状态与回归测试 | 共 262 项，261 通过，1 项为上游显式跳过；包含 16 种显示组合、并发去重、结束事件和不可用数据 |
| Rust 原生宿主、产品注册与客户端开关测试 | 宿主 73 项、独立注册测试 1 项和核心开关持久化测试 1 项通过。后者验证了关闭 Codex 同时停用它的 CLI 和桌面端，重启恢复该设置，其他三端仍启用。布局用例覆盖负坐标、三个不同工作区、100% / 125% / 150% / 200% 缩放、屏幕四边及展开前后图标锚点 |
| Edge / Playwright 三窗组件测试 | 16 种选择、偏好持久化、后台状态独立、两项并发与重复记录、会话跳转、隐藏端通知排队、两个主题入口、系统主题变化和通知等宽数字均通过 |
| Windows 实窗与安装向导 | Release 演示模式下通过 UI Automation 切换全部 16 种组合，检查 HWND 实际宽度与零图标时的隐藏状态；关闭主窗后悬浮条继续运行。独立通知窗具有防激活标志；通过脚本驱动的 Claude 演示回复在主窗收起后弹出，前台焦点保持，通知随后自动消失。安装向导欢迎页与安装程序中文描述均验证为双语品牌 |
| 客户端覆盖 | 真实会话定位与在线额度仍取决于客户端版本、登录及其本机日志。Windows 实窗覆盖本机屏幕；多显示器与混合 DPI 边界由几何自动化用例验证 |

构建副本位于 `D:\CodexData\Workspaces\synapse-p1p5`，成品位于 `D:\CodexData\Artifacts\Synapse-P1-P5\target\release`。首次打包时 Tauri 将 NSIS 工具缓存写入 `C:\Users\Admin\AppData\Local\tauri\NSIS`，随后通过 `bundle.useLocalToolsDir` 将构建工具缓存定向到 D 盘的 Cargo target；原缓存保留。

本次安装包 SHA-256 为 `b62dfca3aaaf11d354bac492ff226738b759eb3e43b1c5380885f39f70727629`。构建与验收日志保存在 `D:\CodexData\Artifacts\Synapse-P1-P5\verification`。

可在已安装依赖的构建副本中运行 `pnpm run test:ts` 和 `pnpm -r --if-present run typecheck`。执行 `pnpm run build:windows --bundle` 后，运行 [组件测试](src/apps/desktop/tests/synapse-components.mjs)（`node src/apps/desktop/tests/synapse-components.mjs`，可通过 `SYNAPSE_TEST_BROWSER` 指定 Edge），再运行 [Windows 实窗测试](src/apps/desktop/tests/synapse-windows.ps1)（`-Executable` 指向生成的 Synapse.exe，`-Scratch` 指向测试临时目录）。

## P0 基线与交付位置

- 上游为 [jazzenchen/agent-hud-open](https://github.com/jazzenchen/agent-hud-open)。使用 `origin/main` 的 `2be0262a606002d0736e8f120f572d77e6c92a7a`，`git describe --tags --long` 为 `v0.7.1-34-g2be0262a`。Tauri 开源工作区自身的版本为 0.1.0。
- 项目根目录 `D:\Synapse`，独立开发分支 `dev/synapse-p0`。本地基准分支 `upstream-p0` 指向同一提交，完整 Git 历史已取回。用户已有图标和原始提示词保留原位。P0 只新增本账本、[SPEC.md](SPEC.md) 和[四端能力矩阵与模块改造映射报告](docs/四端能力矩阵与模块改造映射报告.md)，已于 P1 开始前本地存档为 `d3b18b99`。
- `SPEC.md` 与原文逐字节一致，SHA-256 均为 `993e6e93f1c56f4d2f1f4bdbeabc82eb279387e08e7a9a3b65666f3dfeaa8286`。上游跟踪文件的工作树及暂存区没有差异。
- 依照指定的 D 盘目录存储。F 盘未挂载。编译副本在 `D:\CodexData\Workspaces\synapse-p0-build`，由固定 SHA 的 GitHub 源码归档展开；归档中 1,798 个跟踪文件逐个核对 Git blob，差异为零。下载、便携工具链与构建产物分别放在 `D:\CodexData\Downloads\Synapse-P0`、`D:\CodexData\Cache` 和 `D:\CodexData\Artifacts\Synapse-P0`。Codex 桌面版自带的 Node、Git 等工具沿用已有安装。

## Windows 构建与验证

Windows 11 专业版 x64，构建号 26100。Node 24.22.3、pnpm 11.22.0（与 packageManager 一致）、Bun 1.4.5、rustc / Cargo 1.100.1、MSVC 14.44.35207、Windows SDK 10.0.26100.0。补齐便携 Rust 与微软 C++/SDK 工具链，在进程内载入编译环境。Rust 的 Tao fork 由 Cargo 按仓库锁定的修订获取。

| 实际验证 | 结果 | 日志文件（均在上述 Artifacts 目录） |
| --- | --- | --- |
| 固定源码归档与 HEAD 的 blob 比较 | 1,798/1,798 一致 | `source-archive-check.log` |
| `pnpm install --frozen-lockfile --store-dir …`；`cargo fetch --locked` | 均退出 0 | `pnpm-install.log`、`cargo-fetch.log` |
| `pnpm run build` | 前端 Vite 与 MCP TypeScript 编译通过 | `pnpm-build.log` |
| `pnpm run build:windows` | 原版 Tauri x64 Release 退出 0；内建资源编译步骤也通过。采用上游默认 executable-only，安装包属 P7 | `windows-build.log` |
| `pnpm run test:mcp`；`pnpm run test:plugins` | 7 + 32 项通过，无失败 | `test-mcp.log`、`test-plugins.log` |
| `cargo test --locked --release -p agent-hud-messaging --lib` | 159 项通过，无失败。覆盖模型能力、访问关闭、路由、排队与回信。合计 198 项为本次选择的基线测试 | `test-messaging.log` |
| 直接运行编译产物 `agent-hud-mcp.exe` 并通过 stdio 调用 initialize、tools/list | 与原生 engine 配套，协商版本 2025-11-25，无桌面宿主时返回 12 个基础工具 | `native-mcp.log` |
| 真实 Codex App Server | 实际配置与目录查询、隔离线程创建、命名、跨连接入队及按相同 ID 恢复通过 | `codex-probe.log` |

**可执行文件。** 目录为 `D:\CodexData\Artifacts\Synapse-P0\target\release`。保留同目录的辅助程序供原版使用。

| 文件 | 字节 | 本次生成文件的 SHA-256 |
| --- | ---: | --- |
| Agent HUD.exe | 40,881,664 | `919a0b2cf43f7556e7f63ef760dc40f6d49cb424564985f6de421141478f9454` |
| agent-hud-engine.exe | 21,690,368 | `6b61bf3330d66983fd174be5a56bf832c5fbe023c794399513d3f4a4a994543b` |
| agent-hud-acp.exe | 6,502,400 | `2b743dd97974a0e2b409aa9e662e2dcf737041081bda0ed85cff1a23c3869332` |
| agent-hud-mcp.exe | 116,169,216 | `a0974e46b988095faf71f38a6322181cd1d53c8bd28db5e5f70c06c78e934dc1` |

### 在本机复现构建

在含现有 Node 24 和 Git 的 PowerShell 中运行。以下使用已核验的同提交副本和保留在 D 盘的工具，最后一步由子进程载入 MSVC 的 INCLUDE、LIB 及 PATH。

```powershell
Set-Location 'D:\CodexData\Workspaces\synapse-p0-build'
$env:TEMP = 'D:\CodexData\Temp'
$env:TMP = $env:TEMP
$env:XDG_CACHE_HOME = 'D:\CodexData\Cache'
$env:CARGO_HOME = 'D:\CodexData\Cache\cargo'
$env:RUSTUP_HOME = 'D:\CodexData\Cache\rustup'
$env:CARGO_TARGET_DIR = 'D:\CodexData\Artifacts\Synapse-P0\target'
$env:PNPM_HOME = 'D:\CodexData\Cache\pnpm'
$env:npm_config_cache = 'D:\CodexData\Cache\npm'
$env:npm_config_store_dir = 'D:\CodexData\Cache\pnpm-store'
$env:BUN_EXECUTABLE = 'D:\CodexData\Cache\synapse-bun\package\bin\bun.exe'
$env:BUN_INSTALL = 'D:\CodexData\Cache\bun'
$env:BUN_INSTALL_CACHE_DIR = 'D:\CodexData\Cache\bun-install'
$env:BUN_RUNTIME_TRANSPILER_CACHE_PATH = 'D:\CodexData\Cache\bun-transpiler'
$env:TAURI_TOOLS_DIR = 'D:\CodexData\Cache\tauri'
$env:Path = "D:\CodexData\Cache\synapse-pnpm-bin;$env:CARGO_HOME\bin;$env:Path"
pnpm install --frozen-lockfile --store-dir $env:npm_config_store_dir
if ($LASTEXITCODE) { throw '依赖安装失败' }
pnpm run build
if ($LASTEXITCODE) { throw '前端或 MCP 构建失败' }
cmd.exe /d /c 'call D:\CodexData\Cache\Synapse-MSVC\msvc\setup_x64.bat && pnpm run build:windows'
if ($LASTEXITCODE) { throw 'Windows Release 构建失败' }
```

## 未决问题与门禁

1. Antigravity 在此提交已经关闭入站、模型枚举及外部新建。用作发起端时可研究由主动发起的工具调用取回结果；用作执行端仍需允许的原生入口。四端 12 条有向闭环尚未成立。
2. Windows Codex 的模型目录、创建、恢复和排队已经过本机验证。桌面路径不能保证指定模型／effort 的首轮执行。自动审批以 `blocked by policy` 拒绝了真实桌面唤醒测试命令，未观测空闲线程消费消息并产生下一回合。自动审批也拒绝了独立的 `--demo` GUI 启动检查；桌面窗口渲染未验收。上述两次拒绝均发生在命令执行前。
3. Claude Code 桌面内置引擎能运行，CLI 的认证状态为未登录；Harness 的命令、URI、宿主进程和数据目录均未检出。这两端的在线插件唤醒保留为有源码与测试支持的能力，真实宿主收信、模型实用值及同 ID 回执待测。
4. 基线只有消息级回信，Synapse 的分段等待、任务专属 Diff、结构化报告和自动审计均属后续实现。完整实施映射与逐端复验方法见[报告](docs/四端能力矩阵与模块改造映射报告.md)。该记录为 P0 存档时的验收结果。
