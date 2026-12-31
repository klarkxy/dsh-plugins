# Deep View 智能界面

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在助手回复中流式渲染原生图表、流程节点图、交互数学、地图、内联 HTML 卡片与右侧画布原型，并将交互直接转化为回答。

![逐行 deepui-lang 流式生成卡片：骨架占位并在定义到达后原位替换](docs/streaming-skeleton.gif)

## 界面展示

| 深色主题卡片与交互估算 | 9 种 SVG 图表、数学、地图与控件 |
| --- | --- |
| ![深色主题 KPI、趋势图、步骤与交互估算台](docs/cards-overview.gif) | ![9 种原生 SVG 图表、Mafs 交互数学、MapLibre 地图与表单控件](docs/charts-and-inputs.gif) |

| 节点关系图动效与悬停高亮 | 右侧画布实时预览与报错修复 |
| --- | --- |
| ![节点关系图：连线流动动画与悬停高亮](docs/flow-graph.gif) | ![右侧画布预览 HTML 原型并在报错后一键填入输入框修复](docs/canvas-live.gif) |

## 核心能力

| 入口 | 适用场景 | 交互方式 |
| --- | --- | --- |
| **`deepui` 正文卡片** | 架构图、数据趋势、方案对比、代码与差异块、并排提交按钮、可折叠分组、交互估算（28 个原生组件 + 9 种 SVG 图表） | 流式骨架渐进渲染；点击 **填入输入框** 写入草稿后确认发送 |
| **流程图** | 查看操作步骤或节点关系 | 点击步骤展开详情，可切回节点图。分支和循环直接显示为可缩放的节点图 |
| **`ask_view` / `show_view`** | 阻塞式多题确认，或非阻塞任务进度与异步待答卡 | 提交即唤醒当前回合，或点击 **先让模型继续** 转为异步待答 |
| **`deepui-html` 内联卡片** | 无需写文件的定制可视化片段 | 沙箱内流式原地生长，支持明暗主题与一键 **下载 HTML** |
| **`show_canvas` 侧栏画布** | 独立 HTML/SVG 原型、仪表盘与小游戏 | 编辑源码自动刷新预览；运行错误一键 **填入输入框** 交给模型修复 |
| **元素追问** | 深入了解节点、数据点、表格行或地点 | 选中后点击 **问这个** 填入草稿。划词追问默认关闭，设置 `selectionFollowups: true` 可开启 |

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-deep-view.svg)](https://www.npmjs.com/package/@klarkxy/dsh-deep-view)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-deep-view
```

把 `web` 换成你的 profile 名，安装后重启 profile 并刷新页面（无需账号或 API 密钥）。

## 使用

1. 安装或更新后重启 profile 并刷新页面以加载前端渲染组件（包内同时包含 Host 与 Web Client 两部分，无需账号或 API 密钥）。
2. 直接提出架构拆解、趋势分析、方案对比、预算估算、数学函数、地图或页面原型需求，无需点名 Deep View。
3. 卡片内的选项、滑块与按钮实时生效；通过 **填入输入框** 或 **提交** 交回对话，或点击 **复制为 Markdown 表格**；需要纯文本时直接说明即可（可在配置中开启 `replaceNativeAskUser: true` 统一替换内置提问工具）。

## 主要限制

- 声明式卡片不执行任意脚本且受节点/行数上限约束；切勿在卡片中收集密码、密钥或 token。
- 长代码块与长结构化差异块在卡片内部滚动显示；可折叠分组默认收起，首次展开后渲染内部内容，收起时保留已填写的草稿。
- `map` 依赖 OpenFreeMap 在线底图与 WebGL；地图引擎按需加载，离线、无 WebGL 或宿主不支持按需加载时仍可使用地点列表。
- 内存中的待答状态在重启后清空，历史会话中的卡片与消息记录保持可见。
- `deepui-html` 与 `show_canvas` 始终运行在无外网权限的不透明沙箱中（`deepui-html` 源码上限为 131072 字符）；`show_canvas` 仅打包直接相对引用的经典脚本、样式与图片，不支持本地 ES Module 相对导入。

## 署名

上游来源与第三方组件声明见 [NOTICE](NOTICE)。

## 许可证

[Apache License 2.0](LICENSE)
