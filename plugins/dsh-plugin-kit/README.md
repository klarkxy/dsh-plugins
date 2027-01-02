# @klarkxy/dsh-plugin-kit

<!-- release-state-note -->

简体中文 / [English](README.en.md)

DeepSeek Harness 插件共用的运行时与界面支撑库，为本仓库多个功能插件提供统一的插件页设置、官方样式适配与诊断日志。

![@klarkxy/dsh-plugin-kit 共享能力架构](docs/architecture-zh.svg)

## 核心能力

- **插件页设置**：每个插件的设置统一挂在它自己的插件页「设置」标签页里，不进入宿主「设置」列表；条目只在自己的插件页渲染，零跨插件依赖。
- **官方视觉与模型选择器协同**：沿用宿主主题变量自动适配深浅色模式；安装 `@klarkxy/dsh-model-picker` 后可平滑升级选模体验。
- **运行时基础支撑**：统一提供轮转诊断日志、兼容存储与宿主通信辅助，以及子代理会话识别，避免全局事件误触发到后台子代理。

![插件页设置与独立启用示意](docs/shared-settings-zh.svg)

## 安装

本库为内部共享支撑包，由依赖它的功能插件在安装时**自动安装**，普通用户无需单独安装；插件开发者请直接查阅源码与类型声明。

## 注意事项

- 仅作为共享支撑库提供基础能力，单独启用时不会向界面新增独立功能入口。
- 涉及全局会话事件的插件默认仅对人工顶层会话生效，后台子代理会话会被自动排除。
- 插件页设置需要 DSH 0.4 及以上版本；完整能力与使用方式随各功能插件一起交付，请以对应功能插件说明为准。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-plugin-kit.svg)](https://www.npmjs.com/package/@klarkxy/dsh-plugin-kit)

## 许可证

[SATA License 2.1](LICENSE)
