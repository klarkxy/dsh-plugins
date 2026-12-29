# ACP Agents

<!-- release-state-note -->

简体中文 / [English](README.en.md)

把兼容 Agent Client Protocol (ACP) 的外部命令行智能体接入 DeepSeek Harness。已在 PATH 上找到的受支持 CLI 会成为模型选择器中的 `acp-` 路由，会话仍由 DeepSeek Harness 管理。

## 使用

本插件仍在开发中。请使用已构建、工作区依赖已解析的本地包，执行 `dsh plugin --profile web add link:<本地包绝对路径>`，重启 DSH 并刷新页面。仓库源码目录含有工作区依赖，不能直接当作独立安装包。

只添加你信任的命令。外部 CLI 使用自己的权限和账号运行，DSH 只能审批 CLI 主动提交的权限请求。不要把会话的只读设置当成对外部进程的系统级隔离。

打开设置中的「ACP 智能体」页：

- 查看发现的 CLI、路径和版本；部分未安装的 CLI 会显示安装提示。
- 点「刷新」重新扫描 PATH 和版本。
- 对支持隔离目录的 CLI 新增账号，并按界面提示登录、检查或删除账号。账号路由形如 `acp-claude@work`，额度或登录失效时在模型选择器里手动切换。
- 添加、编辑或删除自定义 ACP 命令。命令只接受裸命令名、绝对路径或 `~/` 开头的路径。

插件配置里的 `customAgents` 仍然生效，但在设置页中只读：

```json
{
  "customAgents": [
    { "id": "demo", "name": "Demo Agent", "command": "demo-acp-agent", "args": [] }
  ]
}
```

## 当前限制

- CLI 使用自己的文件、终端、搜索和任务工具；常规对话不转发 DeepSeek Harness 的系统提示。摘要等辅助请求会传递对应的任务提示。网页搜索、子代理、提醒、用户提问、插件和 MCP 工具等非重复能力会通过名为 `dsh` 的回环 MCP 服务提供给 CLI，并照常经过 DeepSeek Harness 的审批与展示。
- 权限请求会按当前会话逐项询问；不会选择“总是允许”。
- 会话恢复优先使用 ACP 的 `session/load`；不支持时只附带有限的最近对话摘要。
- 不做账号额度耗尽后的自动切换。
- PTC 模式只暴露 `run_code` 时，本轮不会桥接任何 DeepSeek Harness 工具。
- OpenCode 1.19 的 ACP 在免费额度耗尽等上游流式错误时可能不会结束回合；插件会将这类错误按失败处理并丢弃卡住的会话，但根本修复取决于 OpenCode。
- 部分 CLI 的 MCP 客户端有单次调用超时；如果 DeepSeek Harness 审批等待过久，CLI 侧可能先超时。
- Antigravity 暂未支持：它的 cwd、热进程和 MCP schema 上限需要单独处理。
