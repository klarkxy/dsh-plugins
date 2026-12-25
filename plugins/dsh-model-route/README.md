# @klarkxy/dsh-model-route

<!-- release-state-note -->

简体中文 / [English](README.en.md)

DeepSeek Harness 插件共用的模型路由字段契约与选模菜单库，让各插件统一声明供应商、模型与思考强度，并共享一致的检索与反馈体验。

![@klarkxy/dsh-model-route 统一模型路由架构](docs/architecture-zh.svg)

## 核心能力

- **统一路由声明**：同时支持 Zod 与 Schemastery 声明「供应商 + 模型 + 思考强度」设置，空配置自动回落到宿主默认模型。
- **一致的选模菜单**：复用与 DSH 输入框一致的分组列表、名称子序列检索、键盘导航与可选思考强度滑块；安装 `@klarkxy/dsh-model-picker` 后自动协同增强。
- **完善的状态反馈**：共享模型目录状态，明确展示加载中、加载失败提示与一键重试，避免设置项静默失效。

![共享模型选择菜单交互与状态反馈](docs/picker-states-zh.svg)

## 安装

本库为共享基础包，由依赖它的功能插件在安装时**自动安装**，普通用户无需单独安装；插件开发者请直接查阅源码与类型声明。

## 注意事项

- 仅作为共享契约与组件库使用，单独安装时不会新增独立的插件设置页。
- 可选模型列表与思考强度档位完全跟随你在 DSH 宿主中配置的供应商与模型目录。
- 包含复用自上游的第三方源码署名，详见 [NOTICE.md](NOTICE.md)。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-route.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-route)

## 许可证

[SATA License 2.1](LICENSE)（第三方署名见 [NOTICE.md](NOTICE.md)）
