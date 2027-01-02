# Doro 模式

<!-- release-state-note -->

简体中文 / [English](README.en.md)

为 DeepSeek Harness 提供一个与 **PTC 模式**平级的独立会话模式（**Doro 模式**），底层接入 [doro](https://github.com/klarkxy/doro) 的 `doro mode` 常驻 JavaScript 窗口运行时（不含 TUI）。

## 核心特性

- **与 PTC 模式平级**：作为独立 Agent 预设直接出现在新建会话与输入框模式选择器中，工具清单与官方 PTC 模式完整对齐，仅作用于选用它的会话。
- **全部官方工具与已安装插件统一入窗**：所有 DSH 官方工具（文件读写、检索、终端命令、后台任务、联网搜索、图片读取、子代理、计划模式、待办、定时任务、技能、提问等）以及所有第三方插件与 DSH MCP 工具，全部经由 `require("mcp/dsh")` 接入窗口并走 DSH 原生执行流水线（完整保留审批、守卫、操作系统沙箱、嵌套工具卡片与图片回传）。
- **零工具清单系统提示词与渐进式发现**：系统提示词仅包含精简的 `doro mode` 使用说明，不向提示词灌入全量工具列表或 Schema；模型在窗口内通过 `help()`、`help.search()` 与 `require("mcp/dsh").tools()` 按需发现并调用。
- **常驻窗口、冷归档与软中断保活**：同一会话默认绑定稳定的命名窗口，变量与编号结果（`_` / `_n`）跨轮留存；闲置或重启后通过磁盘冷归档与两拍安全唤醒（`session_archived`）恢复；超时或取消触发 VM 级软中断，保活既有变量。
- **可选 `doro` 内置预设与二进制一键安装**：默认以零内置 IO（`none`）启动 `doro mcp`，可在 **插件 → Doro 模式 → 设置** 按需切换为 `readonly` 或 `coding` 预设，并支持本机自动检测、手动指定路径或直接从 `klarkxy/doro` GitHub Releases 下载并校验 `SHA256SUMS.txt` 安装。

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-doro-mode
```

将 `web` 替换为你的 profile 名称，安装后重启 profile。

## 使用

1. 在 **插件 → Doro 模式 → 设置** 检查本机 `doro` 状态；若尚未安装，可点击 **从 GitHub Releases 安装** 自动下载并校验，或手动指定本机 `doro` 路径。
2. 新建会话并在发消息前打开模式菜单，选择 **Doro 模式**。
3. 模型将通过单一工具 `run_code` 在常驻 JS 窗口中工作，使用 `help()`、`help.search()` 与 `require("mcp/dsh")` 按需发现并调用全部 DSH 官方工具和已安装插件。

## 主要限制

- 仅接入 `doro mode` 运行时能力，不包含 `doro` 独立 TUI 交互界面。
- `doro` 基于纯 Go 的 goja 引擎，支持标准 JavaScript 与 CommonJS `require()`，不支持 TypeScript 语法或 Node.js 原生扩展。
- 默认 `preset: none` 下所有文件与命令均走 DSH 原生工具与沙箱；若在插件设置页主动开启 `doro` 的 `readonly` 或 `coding` 预设，其原生 `fs` / `$` 操作均不经过 DSH 审批与 OS 沙箱，且 `--confine-workdir` 仅在工作区目录约束设为 `always`、或设为 `auto` 且会话权限不为 `danger-full-access` 时生效（设为 `never` 或完全访问权限下不会启用目录约束）。

## 许可证

[SATA License 2.1](LICENSE)
