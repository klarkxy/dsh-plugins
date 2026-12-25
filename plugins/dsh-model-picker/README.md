# 模型选择器

<!-- release-state-note -->

简体中文 / [English](README.en.md)

为 DeepSeek Harness 提供元素周期表式模型卡片面板与可搜索列表，一次选定模型、供应商与思考强度，其他插件也可复用同一选择器。

![模型选择器交互演示：打开模型卡片、直选思考强度、切换合并供应商、打字实时筛选与右键管理](docs/model-picker-demo.gif)

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-picker.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-picker)

## 界面一览

| 深色模式卡片网格 | 跨供应商合并与切换 | 卡片右键管理菜单 |
| --- | --- | --- |
| ![深色主题下的元素周期表式模型卡片与思考强度格](docs/model-picker-cards-dark.png) | ![同一模型跨供应商合并为单张卡片，右上角直接切换供应商](docs/model-picker-provider-switch.png) | ![右键菜单支持收藏、置顶、改简称、复制 ID 与隐藏](docs/model-picker-context-menu.png) |

## 核心交互

| 操作 | 说明 |
| --- | --- |
| **直选模型 / 强度** | 点卡片中部只选模型；点底部强度格（`L / M / H / xH`）一次选定模型与思考强度，再点取消。 |
| **打字即时筛选** | 打开面板直接输入即按名称、简称或供应商匹配（如 `gpt5` → `GPT-5`），回车选首项，Esc 先清空再关闭。 |
| **跨供应商合并** | 多个供应商提供同一模型时自动合并为一张卡片，点右上角切换供应商并尽量保留当前思考强度。 |
| **自定义排版** | 双击简称改名、拖拽卡片边缘插入或拖拽中心互换、顶部滑块调宽度；右键可收藏（★ 置顶）或隐藏。 |
| **共享选择器** | 其他功能插件可在设置页复用本选择器（未安装本插件时自动回退原生菜单）。 |

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-model-picker
```

把 `web` 换成你的 profile 名，重启后在输入框模型菜单的「模型卡片」或模型按钮中使用，无需配置。

## 主要限制

- 只扩展输入框模型选择与共享选择器，「设置 → 模型」页面保持原样。
- 视图、卡片宽度、排序、收藏、隐藏、自定义简称和首选供应商仅保存在当前浏览器，不跨设备同步。
- 子代理会话不提供模型选择，与宿主原生行为一致。
- 与 `reasoning-slider` 同时安装时以本插件为准；禁用或卸载后恢复原按钮。

## 许可证

[SATA License 2.1](LICENSE)
