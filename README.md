# agy-codex

[English](README_EN.md) · [MIT 许可证](LICENSE)

Antigravity（AGY）负责架构、算法与产品设计、规划、实验分析与权衡，以及写作和综合判断，并直接查阅关键证据。Codex 负责实现、调试、测试、审查和多步运维。`agy-codex` 安装精简的分工规则与配套技能，并为每个工作区保存可恢复的 Codex 会话。文生图和图生图优先交给 `codex-task image`。工具不安装启动钩子，也不新建后台服务。

## 快速开始

需要 Node.js 20 或更高版本。macOS、Ubuntu/Linux 和 Windows（PowerShell 或 CMD）均可运行：

```sh
npm install -g agy-codex
agy-codex setup
agy-codex doctor
```

npm 首次发布前，可克隆仓库并在仓库中依次运行 `npm ci`、`npm run build` 和 `npm install -g .`。如果 Windows PowerShell 禁止执行 `.ps1`，请用 `npm.cmd` 和 `agy-codex.cmd`。

缺少 `@openai/codex` 或 `codex-task` 时，`setup` 会在交互终端询问是否全局安装。`--yes` 或 `--install-deps` 表示同意自动安装；`--no-install-deps` 只配置文件。非交互模式下不主动安装，而是给出可复制的命令。需要登录时运行 `codex login`；`doctor` 只读取本地认证状态和已知过期时间，不检查令牌能否通过服务端验证。

## 交接任务

第一轮就用 `agy-codex run` 交接任何 ADB/设备操作（拉取、安装、刷机）、SSH/SCP/rsync 或其他远程服务器操作、源码或脚本修改，以及构建、打包、测试、调试循环，即使看起来只需一两条命令。除发起交接外，AGY 的 `run_command` 每轮只做 1–3 次本地只读查询，例如 `git status`、`ls`、`git diff --stat`。文档、计划、Markdown、设计和综合判断仍由 AGY 负责，并用 `read_file` 亲自核对关键证据。不要用 `invoke_subagent(self)` 或 AGY 编码子代理替代 Codex；AGY 子代理只用于 `browser` 或轻量文档/网页 `research`。

排查问题或分析实验时，先让 Codex 收集证据，返回带 `file:line` 的简报、关键指标表或短摘录。AGY 再亲自查看最关键的 2–4 处源码、差异片段或指标表，作出判断后恢复同一 Codex 会话执行下一轮，只传增量要求。详见[保留 AGY 一手判断的流程](skills/agy-codex/SKILL.md#preserve-agy-insight-while-cutting-quota-burn)。

用简短的 UTF-8 交接文件记录计划路径、相关文件和验收命令。若不想让 Git 跟踪状态和报告，请将它们放到工作区外。

```sh
agy-codex run --cwd . --brief handoff.md --thread-state threads.json -o result.md --json
agy-codex run --cwd . --thread-state threads.json "只重新跑失败的测试"
agy-codex run --cwd . --review --uncommitted
```

首次成功运行后，会话 ID 按解析后的工作区路径保存。第二条命令自动恢复这次会话，只需传入增量要求。`--new` 开始新任务，`--resume ID` 指定会话，`--fork ID` 分叉会话。审查可选 `--uncommitted`、`--base BRANCH` 或 `--commit SHA`，也可不选范围而使用自定义审查要求。审查和失败的运行不会覆盖已有会话。

交接内容可以来自 `--brief`、命令行参数和管道输入，顺序依次为文件、参数、标准输入。`--events-log FILE` 保存原始 JSONL，可能包含任务敏感内容。`--json` 只输出状态、会话 ID、Codex 路径及版本、退出码、输出路径和最终消息。产物的相对路径以调用目录为准。默认沙箱为 `workspace-write`；只读任务可用 `--sandbox read-only`。

### 模型、推理强度与速度

[配套技能](skills/agy-codex/SKILL.md#model-reasoning-effort--fast-mode-selection-matrix)为委派任务提供默认组合：

- **T1**：例行构建/打包、ADB 安装、简短状态或日志检查：`gpt-6.2-sol` / `medium` / `--fast`。
- **T2**：多步日志排查、演示或设备故障、远程 SSH/GPU 训练与评估：`gpt-6.2-sol` / `high` / `--fast`。无人值守或长时间任务（如后台训练、评估和日志监控）用 `--no-fast`。
- **T3**：深度推理、3D/SLAM、ML/DL 架构与训练方案优化、复杂根因诊断：`gpt-6.3-astra` / `medium` 或 `high` / `--no-fast`。

以用户指定值为准；推荐模型不可用时，省略 `--model` 以沿用 Codex 配置。

视频、音频/语音和同步传感器与媒体分析归入 [T3 多模态流程](skills/agy-codex/SKILL.md#multimodal-video-audio-and-sensor-analysis)。

```sh
agy-codex run --brief handoff.md --model gpt-6.2-sol --reasoning medium --fast
agy-codex run --brief handoff.md --no-fast
agy-codex run --brief handoff.md --service-tier flex
```

`--fast` 设置 `service_tier="priority"`；`--no-fast` 设置 `"default"`，即使 Codex 配置已开启 Fast 也会覆盖。三个速度参数都不传时，沿用 Codex 配置。`--service-tier TIER` 需单独使用；具体档位取决于 CLI、服务提供方和模型。在 Codex CLI 0.177.4 上用本地回环验证：`fast` 是 `priority` 的兼容别名，`default` 会关闭优先档，`flex` 会原样传递。未调用线上模型验证档位可用性。

## 配置和升级

`doctor` 和 `upgrade` 按需运行，不在会话启动时执行。

| 命令 | 用途 |
| --- | --- |
| `agy-codex setup --dry-run --json` | 预览规则文件变更和依赖安装命令。 |
| `agy-codex doctor --offline --json` | 不访问 npm，检查本地 CLI、Desktop、SDK、认证、规则、技能、钩子和代理。 |
| `agy-codex upgrade --only codex,codex-task --dry-run` | 检查 npm 版本并预览升级。去掉 `--dry-run` 才会执行；`--yes` 同意安装。Desktop 和内置 SDK 单独报告。 |
| `agy-codex uninstall --sync-gemini-cli` | 删除托管规则及 Gemini CLI 镜像，不卸载 npm 包或删除用户规则。 |

安装和升级会管理 `~/.gemini/config/AGENTS.md` 中的分工块，并安装 `~/.gemini/config/skills/agy-codex/SKILL.md`。自定义规则请写在 `agy-codex` 标记外。安装时会移除旧 `config/rules/codex-delegation-protocol.md` 中的托管块；仅当剩下空白或文件头元数据时才删除该文件。手写规则和自定义内容会保留；`doctor` 仅在旧文件仍存在时报告。卸载时也会清理残留的旧托管块，并仅删除未修改的托管配套技能。安装和升级遇到自定义或非托管的配套技能时会保留并告警。

默认情况下，安装和升级在 `~/.gemini/config/hooks.json` 中管理 `agy-codex-guard`（`PreToolUse`），保留其他用户配置项。用 `--no-hook` 跳过安装或移除已托管的钩子；`uninstall` 也只移除该钩子项。`doctor` 报告 `managed`、`missing` 或 `outdated`。钩子不联网、不启动子进程；找不到 Codex、输入损坏或发生错误时放行，也可用 `AGY_CODEX_BYPASS_GUARD=1` 临时放行。已识别的执行类命令和直接代码编辑会被拦下，其他本地 shell 调用从同轮第 4 次起拦下；委派命令不计数，文档、产物写入和 `read_file` 不受影响。这是工作流熔断器，不是 shell 安全沙箱。

`--sync-gemini-cli` 可将托管块同步到 `~/.gemini/GEMINI.md`。如果存在 CodexTask 技能则单独同步；`--no-sync-skill` 只跳过该可选技能，不影响 agy-codex 配套技能。卸载不移除 CodexTask 技能。升级时用 `--no-rules` 或 `--no-restart-service` 分别跳过规则/技能/钩子同步或服务重启。只有成功升级 `codex-task` 后才会重启正在运行的服务。

用 `agy-codex <命令> --help` 查看全部参数，包括自定义配置目录、npm registry/prefix、模型和二进制路径。

Linux Desktop 检测包含 Ubuntu 包的 `/usr/lib/chatgpt/resources/codex`、`/usr/lib/codex` 和 `/opt/ChatGPT`、`/opt/Codex`（含小写目录）下的资源目录，以及 `$XDG_DATA_HOME/chatgpt`、`$XDG_DATA_HOME/codex`（默认 `~/.local/share`）。也会解析 PATH 中 `chatgpt` / `codex-desktop` 启动器的符号链接，查找旁边的 `resources/codex` 或 `resources/codex-cli/codex`，不会启动 GUI。没有可执行的 bundled CLI 时仍显示 `missing`；两种 CLI 都可用时选版本较新者，同版本优先独立 CLI。

## 开发和发布

```sh
npm ci
npm run verify
```

CI 在三种操作系统上执行 lint、类型检查、测试、构建、打包检查和安装冒烟测试。新包需由有权限的维护者完成首次发布，再为 `wangyendt/agy-codex` 的 `publish-npm.yml` [配置 npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)，允许发布且不填写 Environment。设置仓库变量 `AUTO_PUBLISH_NPM=true` 后，可在 `main` 上手动运行 **Publish npm** 发布尚未发布的版本；如果当前版本已存在，运行 **Bump patch on main**。若分支保护禁止工作流推送，可用 PR 提升版本，合并后手动发布。OIDC 工作流不需要 npm token 或 GitHub PAT。
