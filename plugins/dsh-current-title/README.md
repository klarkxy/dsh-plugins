# 自动标题

<!-- release-state-note -->

简体中文 / [English](README.en.md)

让 DeepSeek Harness 的会话标题紧跟当前处理的任务，同时保留你手动修改过的标题不被覆盖。

![自动跟随当前任务与手动改名锁定流程](docs/flow-zh.svg)

## 设置界面

在 **设置 → 会话管理 → 自动标题** 中可随时刷新当前标题、定制提示词、指定标题模型或切换更新节奏：

![设置 → 会话管理 → 自动标题](docs/settings.png)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-current-title
```

把 `web` 换成你的 profile 名，按提示重启即可；安装后默认启用，可在插件列表中关闭。

## 使用

- **自动格式**：默认按 `月日 | 类型 | 摘要`（如 `0903 | 修复 | 登录回调失败`）自动更新。
- **手动锁定**：手动重命名会话后会标记 **已手动命名**，后续消息不会覆盖；需要时可在设置中点击 **重新生成**。
- **自定义选项**：支持自定义 **标题提示词**（失焦自动保存）、**标题模型**（跟随共享默认辅助模型或单独指定）及 **更新节奏**（每条消息 / 仅首条消息）。

## 主要限制

- 每次生成标题调用一次模型（自动选用最低思考强度）；生成失败时保留原标题。
- 每次调用基于当前会话消息重新生成，委派子代理会话自动跳过并保留宿主默认标题。
- 跟随共享「默认辅助模型」但无法读取该设置时直接报错，不静默回退到未选模型。
- 停用或卸载本插件后，标题生成交还给 DSH 原生标题功能。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-current-title.svg)](https://www.npmjs.com/package/@klarkxy/dsh-current-title)

## 许可证

[SATA License 2.1](LICENSE)
