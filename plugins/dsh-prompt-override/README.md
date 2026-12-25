# 提示词优化

<!-- release-state-note -->

简体中文 / [English](README.en.md)

为 DSH 原生系统提示词补全通用工程工作规范、升级内置工具指引，并自动精简无关的 DSH 开发说明——不改动工具、权限与沙箱。

![原生提示词与提示词优化对比](docs/before-after-zh.svg)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-prompt-override
```

将 `web` 替换为你的 profile 名称并重启；安装后自动对所有会话与子代理生效。

## 核心能力与优先级

![生效优先级与按段自定义](docs/pipeline-zh.svg)

| 增强项 | 效果 |
| --- | --- |
| 通用工作规范 | 在身份说明后插入工程规范（先理解再改、最小改动、改完验证、危险操作前确认、并行调用、用用户语言简洁回复） |
| 内置工具指引 | 改写 `read` / `write` / `edit` / `glob` / `grep` 提升准确性；在 `bash` / `pwsh` 原文后追加 shell 纪律 |
| 智能裁剪开发说明 | 普通项目自动移除每轮附带的 DSH 自身开发说明；使用 `cordis` 等 DSH 定制 Preset 时自动保留 |

### 按需覆盖（可选）

可在 `overrides.json`（位于 `$DSH_HOME/prompt-override/`）中按需开关或替换指定提示词段，修改后重启 profile 生效：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `core` / `tools` | `true` | 是否插入通用工作规范 / 改写内置工具指引 |
| `devContext` | `"auto"` | DSH 开发说明策略：`auto`、`keep` 或 `drop` |
| `coreText` | — | 自定义工作规范文本（设为空字符串可完全关闭） |
| `sections` | `{}` | 按提示词段名替换文本，设为 `null` 可移除该段 |

```json
{
  "devContext": "keep",
  "sections": { "tool:edit": "Read a file before editing it. Keep edits small." }
}
```

## 主要限制

- 仅优化系统提示词，不改动工具自身定义与参数描述，其他插件贡献的提示词保持原样。
- 宿主的计划模式、权限审批与 `minimal` Preset（宿主锁定完整提示词）始终优先。
- 内置规范文本为英文，模型仍按规范使用用户的语言回复。
- 按提示词段名安全匹配：宿主未来改名或重排时自动保留原生文本，不会误切；配置文件损坏时会阻止加载以避免静默回落。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-prompt-override.svg)](https://www.npmjs.com/package/@klarkxy/dsh-prompt-override)

## 许可证

[SATA License 2.1](LICENSE)
