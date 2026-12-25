# Deep View 智能界面

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在助手回复中组合原生图表、对比表格、流程步骤、指标、工作区图片、交互数学、节点图、地图与可调估算视图，并将操作转化为回答。普通 Markdown 正文可与互动界面自然穿插。

## 演示

![逐行 deepui-lang 流式生成卡片：未写到的引用以对应形状骨架占位并在定义到达后原位替换](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue77-skeleton-76182d7.gif)

![正文内联 deepui-html 沙箱卡片随流式输出原地生长，闭合后执行脚本](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue78-inline-html-9e49b03.gif)

![节点图卡片：连线流动动画与语气色发光，悬停节点时其余部分变暗](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-flow-3d8d582.gif)

![模型写出 HTML 并打开 Deep View 画布，预览报错后填入输入框并修复](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-canvas-live.gif)

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-deep-view.svg)](https://www.npmjs.com/package/@klarkxy/dsh-deep-view)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-deep-view
```

把 `web` 换成你的 profile 名，安装后重启 profile。

## 使用

安装或更新后需重启 profile 并刷新页面以加载前端渲染组件；包内同时包含 Host 与 Web Client 两部分，无需账号或 API 密钥。

直接提出架构原理、调用链、数据趋势、方案对比、可调预算、工作区图片展示、互动数学图或地图等需求，无需点名 Deep View。插件会在面向用户的会话中同时提供系统提示词选用策略与核心协议说明，让模型主动用节点关系图说明架构与调用链、用图表呈现趋势、把工作区图片嵌入回复、用本地控件支持多档估算与确认；正文和代码仍可自然穿插。

同一 profile 启用插件后，所有预设的面向用户会话共用这套界面协议，包括普通聊天、计划模式、PTC 代码执行模式，以及使用自定义完整提示词或关闭可选上下文的模式。`deep-view` skill 按需补充 `math`、地图（`map`）、散点图（`scatter`）、分组节点图、内联 HTML 卡片（`deepui-html`）、`show_canvas` 视觉动效规范以及沙箱运行时 SDK（`window.dv`）。你也可以明确要求「用纯文本回答」「只输出 Markdown」；委派子代理不会收到主动选用提示。

### 界面入口与提问模式

- **正文界面（`deepui` 声明）**：模型在段落之间输出 `deepui` 声明块，写成逐行的 `deepui-lang`（每行一条 `name = 表达式`）：流式生成期间会边写边长出已通过校验的节点，尚未写到的引用先以对应形状的骨架占位并在定义到达后原位替换；骨架只在生成期间出现。卡片内的回答通过 **填入输入框** 写入草稿，填入后卡片自动折叠为单行摘要条，由你确认后发送。
- **同步阻塞提问（`ask_view` 工具）**：当模型需要你的明确决定或多题参数才能继续当前回合时调用。卡片停靠在输入框上方等待提交，提交后直接唤醒当前工具调用继续执行；点击 **先让模型继续** 可降级为异步待答状态。开启插件配置 `replaceNativeAskUser: true` 可限制内置的 `ask_user_question` 并统一走 Deep View。
- **任务与异步界面（`show_view` 工具）**：用于在回复正文出现前展示实时进度，或在回合末尾留下不阻塞的待答卡片；更新同一卡片时仅需传入变化的 `deepui-lang` 语句。
- **正文内联 HTML 卡片（`deepui-html` 围栏）**：用于不需要写工作区文件的定制可视化片段。模型直接在回复里写 HTML 片段，流式输出期间自动等待 `<style>` 闭合后再首次显示以避免无样式闪烁，支持预设初始高度与 DOM diff 原地生长，围栏结束后统一执行 `<script>` 并激活事件处理器；内置随明暗主题自适应的 SVG 与组件语义色板，生成完成后支持一键 **下载 HTML** 离线保存为独立文件。始终运行在不透明沙箱（`sandbox="allow-scripts"`，从不启用 `allow-same-origin`）中，无网络访问且不受「显示代码工作视图」开关限制。
- **沙箱画布与侧栏预览（`show_canvas` 工具）**：在右侧 Sidebar 打开全高可运行的 HTML/SVG 预览，适合独立原型、仪表盘或完整页面；先用 `write` 写入 `.html` 文件再调用一次，之后用 `edit` 修改（含相对引用的 `.js`、`.css` 与静态图片）会自动刷新预览。画布成为 `.html` / `.htm` 文件的默认渲染器。
- **沙箱运行时 SDK 与预置样式**：`deepui-html` 与 `show_canvas` 页面均可调用内置的 `window.dv`：`dv.ask` 将追问（可附带当前交互上下文）只填入输入框草稿而不静默发送、`dv.getState` / `dv.setState` 在卡片内保存与恢复交互状态（`show_canvas` 编辑刷新后保留状态）、`dv.theme` / `dv.onThemeChange` 读取并订阅宿主主题令牌与明暗、`dv.openSidebar` 请求在右侧栏展开画布、`dv.reportError` 上报运行错误。页面包在 `<div class="dvui-root">` 中即可启用基于 `--dsw-*` 令牌的预置样式与自适应 SVG 语义色类，离线可用。

### 画布预览

- **双尺寸体制与主题桥接**：沙箱始终保持不透明源隔离，自动设置 `data-card-sizing="content|viewport"`（内联流式卡片用内容高度并平滑跟随尺寸变化，侧栏用视口高度），内置现代无衬线字体与内存态 Storage 兼容兜底，只读桥接当前 `--dsw-*` 官方主题令牌与 `color-scheme`，并将断链 `<img>` 回退为 `alt` 占位。
- **「显示代码工作视图」与自动刷新**：`show_canvas` 预览工作区文件时受宿主「显示代码工作视图」开关控制；运行错误汇总在预览下方可关闭错误条，可一键 **填入输入框** 交由模型修复，修复保存后自动重载并清空错误条。`show_canvas` 在返回前还会运行静态语法/资源/明文凭据脱敏预检及短窗口首屏探针，发现问题可在同一回合内自愈。

### 组件、互动视图与公式

- **24 个核心原生组件与 9 种 SVG 图表**：
  - 布局：`stack`、`row`、`tabs`（多标签切换；外层 `stack`/`row` 支持 `let` 公式变量与 `State` 本地状态，所有组件均支持 `when` 条件显隐）
  - 展示：`text`、`callout`、`badge`（行内状态标签，可放进表格单元格）、`metric`（支持环比 `delta`、迷你趋势 `trend`、目标 `target`）、`progress`（支持 `segments` 分段条与 `variant: "ring"` 环形）、`steps`（最多 12 步，支持时间戳与可折叠详情）、`sources`（支持序号与正文脚注锚点）、`table`（行内 Markdown、列格式 `number`/`currency`/`percent`/`badge`/`bar`/`sparkline`、排序/高亮/首列冻结）、`image`（支持工作区内相对路径图片经 Host 读取嵌入输出流，或 `https` 图片，加载失败回退 `alt`）
  - 图表：`chart` 原生 SVG 支持 `bar`、`hbar`、`line`、`area`、`donut`、`sparkline`、`histogram`、`waterfall`，以及点击按类别筛选的原生 SVG `scatter` 散点图；支持表格视图切换与数据复制
  - 交互与探索：`flow`（React Flow + dagre 自动分层排版、子图分组、流光连线与节点选中）、`math`（Mafs 交互坐标系、可拖动点与表达式/参数方程曲线）、`map`（MapLibre 地图与无障碍地点列表）、`slider`、`number`、`choice`（单选、`multi` 多选与自定义输入）、`toggle`、`input`、`action`（本地状态与参数快捷按钮，仅在卡片内即时切换不触发提交）、`options`、`submit`；公式内置 `currency` 货币格式化与 `compact` 紧凑数值缩放等常用函数
- **复制为 Markdown 表格**：卡片包含表格或图表时，标题栏提供 **复制为 Markdown 表格**，按当前控件状态复制对应数据。
- **元素追问与划词浮层**：「问这个」按钮将节点、数据点、表格行或地点的上下文追问只填入输入框草稿；助手回复正文划词浮层提供 **解释 / 画图 / 举例**。
- **历史旧版卡片兼容**：包含已精简历史组件的旧对话卡片会以只读摘要折叠卡温和展示并保留原始内容查看入口，不会出现报错。

## 主要限制

- **封闭原生控件与上限**：声明式 `deepui` / `show_view` / `ask_view` 不执行任意 JavaScript 或 HTML；组件数、层级、数据行数、节点连线与地点数均受上限约束。`map` 使用 OpenFreeMap 明暗底图与 OpenStreetMap 署名，不支持自定义瓦片样式；离线或无 WebGL 时仍可使用下方地点列表。
- **会话与生命周期**：仅真人顶层会话中有效的 `ask_view` / `show_view` 可直接通过 Host 提交回答；内存中的待答状态会在重启后清空，已保存卡片与消息仍留在会话记录中。不要用卡片收集密码、密钥或 token。
- **内联 HTML 与画布隔离边界**：`deepui-html` 与 `show_canvas` 始终以 `sandbox="allow-scripts"` 不透明源运行。`deepui-html` 上限 131072 字符，禁止外链与 `javascript:` 跳转链接，流式输出期间冻结脚本与内联事件处理器，仅在围栏闭合后激活。`show_canvas` 仅打包直接相对引用的经典 `<script src>`、`<link rel="stylesheet">` 与静态 `<img src>`，不支持本地 ES Module 相对导入。`dv.ask` 仅填草稿不静默发送，`dv.openSidebar` 仅对 `show_canvas` 可用。

## 署名

上游来源与第三方组件声明见 [NOTICE](NOTICE)。包括逐行 `deepui-lang` 解析移植（[OpenUI Lang](https://github.com/thesysdev/openui)，MIT）、沙箱尺寸与预检设计参考（[liliMozi/showcard](https://github.com/liliMozi/showcard)）、画布排版动效规则（[google-gemini/demolab](https://github.com/google-gemini/demolab)，Apache-2.0）及内联 DOM diff（[morphdom](https://github.com/patrick-steele-idem/morphdom)，MIT）。

## 许可证

[Apache License 2.0](LICENSE)
