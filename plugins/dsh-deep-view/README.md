# Deep View 智能界面

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在助手回复中组合原生图表、对比、流程步骤、指标、可调估算与可探索互动视图，并将操作转化为回答。普通 Markdown 正文可与互动界面自然穿插。

## 演示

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

直接提出架构原理、调用链、数据趋势、方案选型、可调预算、互动数学图、数据探索或地图等需求，无需点名 Deep View。插件会在面向用户的会话中同时提供系统提示词选用策略与运行时协议说明，让模型主动用节点关系图说明架构与调用链、用图表呈现数据趋势、用本地控件支持多档估算与追问确认；正文和代码仍可自然穿插。

同一 profile 启用插件后，所有预设的面向用户会话共用这套界面协议，包括普通聊天、计划模式、PTC 代码执行模式，以及使用自定义完整提示词或关闭可选上下文的模式。切换模式无需重新配置。工具不可用时仍可在回复正文中生成常用视图；计划模式的执行限制、用户指定格式和严格结构化输出要求仍然有效。

常用关系图、图表、对比表、步骤、可调估算（含 `slider`、`number`、`choice`、`toggle`）以及快捷选项、确认与提交（`options`、`confirm`、`submit`）无需先加载 skill。`deep-view` skill 保留为互动数学坐标系（`math`）、联动散点探索（`explore`）、地图（`map`）及多字段复合表单（`form`）的参考。你也可以明确要求「用纯文本回答」「只输出 Markdown」或指定其他格式；简短事实与纯代码任务不会被强行套上卡片。委派子代理不会收到这套主动选用提示，汇总答案的主会话负责组织最终界面。

### 界面入口与提问模式

- **正文界面（`deepui` 声明）**：模型在段落之间输出 `deepui` 声明块，让图表、表格、指标与估算留在阅读顺序中。声明块正文可写成逐行的 `deepui-lang`（每行一条 `name = 表达式`，首选）或单根 JSON：逐行写法会在流式生成期间边写边长出已通过校验的节点，JSON 写法仍需等整段完整后才渲染。卡片内的回答操作通过 **填入输入框** 写入草稿，填入后卡片自动折叠为单行摘要条（可随时点击展开重调），由你确认后发送。
- **同步阻塞提问（`ask_view` 工具）**：当模型需要你的明确决定或多题参数才能继续当前回合时调用。卡片停靠在输入框上方等待提交，提交后直接唤醒当前工具调用继续执行，无需额外插入用户消息；若不想阻塞，可点击停靠栏上的 **先让模型继续** 将卡片降级为异步待答状态，让模型先按默认假设继续工作。若希望彻底禁用宿主内置的 `ask_user_question` 并统一走 Deep View，可在插件配置中开启 `replaceNativeAskUser: true`。
- **任务与异步界面（`show_view` 工具）**：用于在回复正文出现前展示实时进度，或在回合末尾留下不阻塞的待答卡片。进度类视图通过输入框上方一个可替换的活动槽位实时刷新；待答卡片在回合运行期间可停靠在输入框上方，回复结束后保留在正文中，同一时间每个会话仅允许一个可编辑的待答卡片。
- **沙箱画布卡片与侧栏预览（`show_canvas` 工具）**：支持两种挂载表面——传入 `surface: "inline"`（可选声明 `preferred_width: 240..1200` px，对话解释型可视化建议写入 `.dsh/deep-view/` 隐藏缓存目录以免污染仓库根目录）可在聊天消息流中直接挂载自适应高度的 HTML/SVG 沙箱卡片，适合状态机步进推演与自定义交互示意图，并支持一键在右侧栏展开；默认 `surface: "sidebar"` 在右侧 Sidebar 打开全高可运行预览。画布会成为 `.html` / `.htm` 文件的默认渲染器，原生 HTML 预览仍可在渲染器下拉中选择。

### 画布预览

- **画布排版与动效规范**：`deep-view` skill 还携带画布页面的布局、字体与动效规则——首屏直接呈现核心内容，跟随宿主主题色并保持可读对比度，限制字体与字号数量，避免装饰性堆砌，并使用遵守减弱动态效果设置的短过渡。
- **双尺寸体制与宿主主题桥接**：沙箱严格保持不透明源 `sandbox="allow-scripts"`（不启用 `allow-same-origin`），自动向根元素注入 `<html data-card-sizing="content|viewport">`（聊天内联为 `content` 内容定高并经 `ResizeObserver` 平滑同步高度，右侧栏为 `viewport` 视口定高，防止 `100vh` 自激死循环），同时将宿主当前生效的 `--dsw-*` 官方主题令牌与 `color-scheme`（明暗切换实时同步）只读桥接至沙箱内部；受阻或断链的 `<img>` 自动回退为 `alt` 说明占位（上述 `data-card-sizing` 双尺寸体制、宽度区间裁剪与断链图片占位设计参考了 [liliMozi/showcard](https://github.com/liliMozi/showcard) Agent Showcard 1.0 规范）。
- **需要开启「显示代码工作视图」**：画布只在宿主的「显示代码工作视图」开关开启时注册并运行脚本；关闭时工具结果卡片会提示开启状态并提供快捷开启入口，未开启前侧栏回落为原生静态 HTML 预览。
- **错误条与填入输入框**：预览脚本抛错、未处理的 Promise 拒绝、`console.error` 以及 `<img src>` / `<script src>` / `<link rel="stylesheet">` 子资源加载失败都会汇总在预览下方的错误条中（相同报错合并计数，打包的本地脚本自动映射回工作区相对文件名与行号）。点 **填入输入框** 会把错误列表写入草稿交给模型修复——已有草稿时先询问替换或追加，绝不自动发送；也可复制错误。
- **前置静态预检与同轮首屏回执**：`show_canvas` 在返回前自动检查内联与打包 `.js` 语法错误、本地 `<script type="module" src>` / `<base href>` 跳过提示、缺失相对依赖、未声明 `fill` 的开放 `<svg>` 路径及 5 类常见硬编码密钥特征（仅脱敏提示行号、不回显密文，设计灵感参考 [liliMozi/showcard](https://github.com/liliMozi/showcard) Agent Showcard 1.0 规范 §7.3），并在有活跃客户端时通过短窗口首屏探针将首屏运行异常或零高度塌陷直接带回当前轮次供模型自愈；交互期报错仍仅保留在底部错误条由人工确认。
- **自动刷新**：模型随后用 `edit` 修改文件（包括相对引用的本地脚本与样式）会自动重载预览并清空错误条，无需重新调用工具。

### 组件、互动视图与公式

各入口共用同一套组件与共享状态：

- **布局与基础组件**：布局支持 `stack`、`row`（最外层布局可定义 `let` 变量供公式读取）；展示支持 `text`、`metric`、`table`（单元格支持行内 Markdown 代码、加粗与链接）、`chart`（`bar`、`hbar`、`line`、`area`、`donut`，支持表格视图切换与复制数据）、`progress`、`callout`、`sources` 与 `steps`；本地输入支持 `slider`、`number`、`choice`（支持单选、`multi: true` 多选复选框与 `allowCustom: true` 自定义补充输入）与 `toggle`。
- **公式计算**：写作 `{ "=": "price * count" }`，支持四则运算、幂运算（`**` 与 `^`）、比较、条件表达式、内置常量（`PI`、`E`）与固定数学/聚合函数集（含面向多选数组的 `count`、`join`、`contains`），不执行任意 JavaScript。
- **四类可探索视图**：
  - `math`（Mafs）：在声明的 `domain` 与 `range` 内绘制坐标系，支持 1–4 个可拖动坐标点与最多 4 条 `f(x)` 曲线。视图固定在声明范围内（不平移、不缩放），曲线与同卡片公式可实时读取各点坐标、本地控件与 `let` 变量。
  - `flow`（React Flow）：绘制声明的节点关系图，省略节点坐标时自动按拓扑分层排版并自适应四向连线，支持彩色、虚线与流动方向动画连线、高亮节点、自动色调图例，以及平移、缩放、拖动节点排布和选中节点查看详情，选中结果可供同卡片读取（不支持新增、删除或连接节点）。
  - `explore`（Vega-Lite）：将内联标量数据画成散点图并附带可折叠数据表，支持点击数据点按分类筛选或拖拽框选 `x`/`y` 区间（双击清除），选择结果联动回卡片。
  - `map`（MapLibre）：显示声明的地点与路线，并在地图旁始终渲染无障碍地点列表；选中的地点同步供给同卡片读取。
- **同卡片联动**：输入控件变更以及数学点坐标、节点、地点或散点选择会立即驱动同卡片公式、指标与表格重算，无需再次请求模型，并一并写入可读回答。

### 回答、自动折叠与恢复

- **回答方式与复合表单**：支持 `options`（单选/多选及 `allowCustom` 自定义回答输入）、`confirm`、`form` 与 `submit`，也可在 `stack` 中组合多组单选/多选 `choice`、滑块、开关与 `form`/`submit` 一次性提交。`ask_view` 与 `show_view` 的直接提交在写入前由 Host 按声明的控件与当前 `revision` 校验；正文 `deepui` 卡片（以及在非阻塞 `show_view` 卡片中选择 **填入输入框**）会把回答格式化填入草稿（输入框已有草稿时会先询问替换或追加），从不静默发送。
- **已答自动折叠**：卡片完成回答或填入输入框后会自动收起为紧凑的单行摘要回执条，展示标题与已选摘要，点击即可随时展开查看完整详情或再次收起。
- **原地更新**：`show_view` 可携带 `view_id` 与上一版 `revision` 在原位置替换卡片为新版本；过期的 `revision` 或针对已替换、已关闭卡片的回答会被拒绝，不会覆盖最新状态。
- **恢复与只读**：直接提交的回答（含同步 `ask_view` 回执与异步跟进消息）以及可明确对应的输入框回答会在刷新或重新打开会话后随界面恢复；已回答过的卡片保持只读折叠回执状态。

## 主要限制

- **选用与渲染时机**：提示策略会引导模型主动选用界面，但不保证每次生成卡片，也不会强制所有回复使用可视化布局或改变普通 Markdown 的渲染。`deepui` 围栏写成 JSON 时需等整段完整后才渲染，写成逐行 `deepui-lang` 时会边写边渲染已通过校验的部分，读不懂的那一行只丢该行，结束后的报错带行号；常见的字段别名、字符串数字、缺省输入 ID 和多余展示字段会自动规范化，仍无法安全识别的声明会显示校验原因并保留原始代码供查看。
- **封闭原生控件**：不支持任意 JavaScript、HTML 或 `html` 组件，也不支持导出 PNG。`explore` 仅接受内联标量行数据（不支持完整 Vega-Lite spec 或远程数据源）；`map` 仅接受坐标与路线（不支持自定义样式 URL、瓦片服务或 API Key）；`flow` 仅渲染声明的节点和连线（不支持自定义节点组件）。
- **工具调用边界更新**：`show_view` 的活动更新以工具调用为边界，不会从其他长耗时工具内部流式推送进度，也不会改写历史工具结果。
- **会话与生命周期边界**：仅真人顶层会话或普通会话分叉中有效的 `ask_view` / `show_view` 可直接通过 Host 提交回答（委派子代理不能收集直接回答）。插件重启会清除内存中未决的待答状态，但已保存内容仍可在会话中查看。
- **卡片有效期与隐私**：待答卡片在提交回答或收到新的普通用户消息后关闭，已回答卡片变为只读，未提交的本地调节不会自动持久化。请勿使用界面收集密码、密钥或 token。
- **画布预览边界与演进方向**：声明式 `deepui` / `show_view` 卡片入口依旧不执行任意 JavaScript 与 HTML。`show_canvas`（含内联卡片与侧栏面板）复用双层不透明 `Blob` + `sandbox="allow-scripts"` 隔离管线，零同源 HTTP 暴露面：仅打包直接相对引用的经典 `<script src>` 与 `<link rel="stylesheet">`，不支持本地 ES module 导入、CSS `url()`/`@import` 引用本地文件或 `fetch` 本地文件（后续若需原生支持多文件 ES Module 与流式媒体 `Range` 请求，可进一步评估参考 [liliMozi/showcard](https://github.com/liliMozi/showcard) §1.1 的实例级 Scope-Ticket 路径前缀与 Serve-Time Injection 架构）；声明 `<base href>` 的页面不会打包本地依赖，请避免该元素。关闭「显示代码工作视图」时回落为原生静态预览；`show_canvas` 仅面向用户的顶层会话可用。
- **地图环境依赖**：地图加载固定的公开远程示例底图，不接受其他样式源；离线、无 WebGL 或底图加载失败时，卡片会显示提示，下方的地点列表仍可正常选择。
- **体积与数量上限**：卡片载荷大小、组件数量与层级、曲线数、节点与连线数、数据行数及地点数均受上限限制，超限会被直接拒绝而不会静默截断。
- **外观随宿主适配**：主题配色与实际渲染取决于当前安装的 DSH Web Client。

## 署名

上游来源与第三方组件声明见 [NOTICE](NOTICE)。画布静态凭据脱敏预检、`data-card-sizing` 双尺寸体制防自激及断链图片 `alt` 占位垫层的设计灵感参考了 [liliMozi/showcard](https://github.com/liliMozi/showcard)（Agent Showcard 1.0 规范）。画布视觉与动效规则凝练自 [google-gemini/demolab](https://github.com/google-gemini/demolab)（Apache-2.0）。

## 许可证

[Apache License 2.0](LICENSE)
