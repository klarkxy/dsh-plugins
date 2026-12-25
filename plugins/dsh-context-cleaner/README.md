# 上下文面板清理

<!-- release-state-note -->

简体中文 / [English](README.en.md)

隐藏 `dsh-context` 仪表盘右上角的插件信息卡与推广卡，让统计卡片自然铺满顶部整行。

![dsh-context 仪表盘清理前后对比](docs/before-after-zh.svg)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-context-cleaner
```

将 `web` 换成你的 profile 名，按提示重启并在插件列表中启用；需先安装并启用 `dsh-context`。

## 使用

启用即生效，无需配置：上下文标签页与侧边栏入口中的干扰卡片会自动隐藏，右列无缝收起；停用或卸载后立即恢复原貌。

## 主要限制

- 仅负责清理界面样式，不提供上下文面板本身（需配合 `dsh-context` 使用）。
- 视觉隐藏依赖 `dsh-context` 当前界面结构，上游大改版时可能需要同步更新。
- 仅在界面层隐藏卡片，`dsh-context` 后台仍会照常请求推荐内容。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-context-cleaner.svg)](https://www.npmjs.com/package/@klarkxy/dsh-context-cleaner)

## 许可证

[SATA License 2.1](LICENSE)
