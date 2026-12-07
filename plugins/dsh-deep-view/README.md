# Deep View 智能界面

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在助手回复中组合原生图表、对比、流程步骤、指标、可调估算与可探索互动视图，并将操作转化为回答。普通 Markdown 正文可与互动界面自然穿插。

## 演示

![逐行 deepui-lang 流式生成卡片：未写到的引用以对应形状骨架占位并在定义到达后原位替换](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue77-skeleton-76182d7.gif)

![正文内联 deepui-html 沙箱卡片随流式输出原地生长，闭合后执行脚本](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue78-inline-html-9e49b03.gif)

![将卡片钉到右侧栏 Deep View 看板并导出为 PNG 或 Markdown 表格](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue82-board-c7be50c.gif)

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

常用关系图、核心图表、对比表、步骤、指标、可调估算（含 `slider`、`number`、`choice`、`toggle`、`input`）以及快捷选项、按钮组、追问芯片与提交（`options`、`actions`、`suggestions`、`submit`）无需先加载 skill。`deep-view` skill 按需提供扩展原生组件（如 `tabs`、`wizard`、`decision`、`compare`、`diff`、`mermaid`、`quiz` 等）、特种图表、互动数学坐标系（`math`）、地图（`map`）、沙箱 SDK（`window.dv`）与画布视觉动效规范。你也可以明确要求「用纯文本回答」「只输出 Markdown」或指定其他格式；简短事实与纯代码任务不会被强行套上卡片。委派子代理不会收到这套主动选用提示，汇总答案的主会话负责组织最终界面。

### 界面入口与提问模式

- **正文界面（`deepui` 声明）**：模型在段落之间输出 `deepui` 声明块，让图表、表格、指标与估算留在阅读顺序中。声明块正文写成逐行的 `deepui-lang`（每行一条 `name = 表达式`）：流式生成期间会边写边长出已通过校验的节点。逐行写法里还没写到的引用会先以对应形状的骨架占位（指标块、表格行、图表区域或通用块），定义到达后原位替换，卡片不会跳动；骨架只在生成期间出现，不会进入保存的卡片、回答或修订。卡片内的回答操作通过 **填入输入框** 写入草稿，填入后卡片自动折叠为单行摘要条（可随时点击展开重调），由你确认后发送。
- **同步阻塞提问（`ask_view` 工具）**：当模型需要你的明确决定或多题参数才能继续当前回合时调用。卡片停靠在输入框上方等待提交，提交后直接唤醒当前工具调用继续执行，无需额外插入用户消息；若不想阻塞，可点击停靠栏上的 **先让模型继续** 将卡片降级为异步待答状态，让模型先按默认假设继续工作。若希望彻底禁用宿主内置的 `ask_user_question` 并统一走 Deep View，可在插件配置中开启 `replaceNativeAskUser: true`。工具的 `view` 参数接受与正文声明块写法相同的 `deepui-lang` 字符串。
- **任务与异步界面（`show_view` 工具）**：用于在回复正文出现前展示实时进度，或在回合末尾留下不阻塞的待答卡片。进度类视图通过输入框上方一个可替换的活动槽位实时刷新；待答卡片在回合运行期间可停靠在输入框上方，回复结束后保留在正文中，同一时间每个会话仅允许一个可编辑的待答卡片。工具的 `view` 参数同样接受 `deepui-lang` 字符串。
- **正文内联 HTML 卡片（`deepui-html` 围栏与 `show_widget` 工具）**：模型直接把 HTML 片段写在回复里，卡片在原位随流式输出长出来，围栏结束后才统一执行其中的 `<script>`；流式期间只更新静态 DOM，用 DOM diff 原地打补丁而不是整页替换，所以不会闪白，滚动位置与已输入的内容都保留。`show_widget({ title, html })` 用工具参数挂载同一张卡片，但工具参数要等结果返回才能绘制，所以流式形态是围栏。卡片运行在不透明沙箱（`sandbox="allow-scripts"`，从不启用 `allow-same-origin`）中，高度自适应并跟随宿主明暗主题，不写工作区文件、不能访问网络，因此不需要开启「显示代码工作视图」。
- **沙箱运行时 SDK 与预置设计系统**：内联 HTML 卡片与画布页面都能直接调用 `window.dv`。`dv.ask` 只把追问填入输入框草稿（已有草稿时先询问替换或追加，绝不自动发送）；`dv.answer` 走与原生卡片相同的回答与修订校验，只能回答当前会话里打开的待答卡片，过期修订会被拒绝；`dv.state` / `dv.setState` 读写随会话保存的卡片状态（刷新页面后恢复，单卡上限 8 KiB）；`dv.theme` / `dv.onThemeChange` 读取宿主主题令牌与明暗；`dv.openSidebar` 请求把这张卡片展开到右侧栏；`dv.reportError` 主动把错误送进错误条。卡片内还预置了一份基于 `--dsw-*` 官方令牌的轻量样式（卡片、徽章、网格、tabs、按钮、表格、指标、提示条、进度条），用 `<div class="dvui-root">` 包住内容即可启用。SDK 与样式都随包内置，不加载任何外部库或 CDN，离线可用。
- **沙箱画布与侧栏预览（`show_canvas` 工具）**：在右侧 Sidebar 打开全高可运行的 HTML/SVG 预览，适合独立原型、小游戏、仪表盘或完整页面；先用 `write` 写入 `.html` 文件再调用一次，之后的文件修改会自动刷新预览。画布会成为 `.html` / `.htm` 文件的默认渲染器，原生 HTML 预览仍可在渲染器下拉中选择。

### 画布预览

- **画布排版与动效规范**：`deep-view` skill 还携带画布页面的布局、字体与动效规则——首屏直接呈现核心内容，跟随宿主主题色并保持可读对比度，限制字体与字号数量，避免装饰性堆砌，并使用遵守减弱动态效果设置的短过渡。
- **双尺寸体制与宿主主题桥接**：沙箱严格保持不透明源 `sandbox="allow-scripts"`（不启用 `allow-same-origin`），自动向根元素注入 `<html data-card-sizing="content|viewport">`（聊天内联为 `content` 内容定高并经 `ResizeObserver` 平滑同步高度，右侧栏为 `viewport` 视口定高，防止 `100vh` 自激死循环），同时将宿主当前生效的 `--dsw-*` 官方主题令牌与 `color-scheme`（明暗切换实时同步）只读桥接至沙箱内部；受阻或断链的 `<img>` 自动回退为 `alt` 说明占位（上述 `data-card-sizing` 双尺寸体制、宽度区间裁剪与断链图片占位设计参考了 [liliMozi/showcard](https://github.com/liliMozi/showcard) Agent Showcard 1.0 规范）。
- **需要开启「显示代码工作视图」**：`show_canvas` 的工作区文件预览只在宿主的「显示代码工作视图」开关开启时注册并运行脚本；关闭时工具结果卡片会提示开启状态并提供快捷开启入口，未开启前侧栏回落为原生静态 HTML 预览。正文内联 HTML 卡片不读工作区文件、也没有网络访问，因此不受这个开关限制。
- **错误条与填入输入框**：预览脚本抛错、未处理的 Promise 拒绝、`console.error` 以及 `<img src>` / `<script src>` / `<link rel="stylesheet">` 子资源加载失败都会汇总在预览下方的错误条中（相同报错合并计数，打包的本地脚本自动映射回工作区相对文件名与行号）。点 **填入输入框** 会把错误列表写入草稿交给模型修复——已有草稿时先询问替换或追加，绝不自动发送；也可复制错误。
- **前置静态预检与同轮首屏回执**：`show_canvas` 在返回前自动检查内联与打包 `.js` 语法错误、本地 `<script type="module" src>` / `<base href>` 跳过提示、缺失相对依赖、未声明 `fill` 的开放 `<svg>` 路径及 5 类常见硬编码密钥特征（仅脱敏提示行号、不回显密文，设计灵感参考 [liliMozi/showcard](https://github.com/liliMozi/showcard) Agent Showcard 1.0 规范 §7.3），并在有活跃客户端时通过短窗口首屏探针将首屏运行异常或零高度塌陷直接带回当前轮次供模型自愈；交互期报错仍仅保留在底部错误条由人工确认。
- **自动刷新**：模型随后用 `edit` 修改文件（包括相对引用的本地脚本与样式）会自动重载预览并清空错误条，无需重新调用工具。

### 组件、互动视图与公式

各入口共用同一套组件与共享状态：

- **布局与基础组件**：布局支持 `stack`、`row`（最外层布局可定义 `let` 变量供公式读取）；展示支持 `text`、`metric`（可带环比变化 `delta`、迷你走势 `trend` 与目标达成 `target`）、`table`（单元格支持行内 Markdown 代码、加粗与链接；列可声明 `format`（`number` / `currency` / `percent` / `badge` / `bar` / `sparkline`），表格可开启表头点击排序 `sortable`、行高亮 `highlightRows` 与首列冻结 `freezeFirstColumn`）、`chart`（`bar`、`hbar`、`line`、`area`、`donut`、`funnel`、`waterfall`、`histogram`、`boxplot`、`radar`、`heatmap`、`sankey`（流量桑基图）与 `gantt`（日期轴甘特图）支持表格视图切换与复制数据；联动散点 `scatter` 提供可折叠的数据表，可点击数据点按分类筛选或拖拽框选 `x`/`y` 区间，选择结果联动回卡片；另支持堆叠（`stacked`）、柱线组合（系列 `type: "line"`）、无坐标轴的迷你走势 `sparkline`、目标线（`target`）与标注（`annotations`））、`progress`（可用 `segments` 分段堆叠，或 `variant: "ring"` 环形变体）、`callout`、`sources`（可开启 `numbered: true`：按顺序编号、展示域名、悬停或聚焦显示预览卡，并为每条来源提供正文脚注可链接的锚点）与 `steps`（最多 12 步，可带时间戳 `time`，并可用 `collapsible: true` 折叠详情）；展示另有 `badge`（行内状态标签，可直接放进表格单元格）、`gauge`（环形/半环仪表）、`compare`（2–3 列对比卡，可标记推荐项）、`decision`（加权决策矩阵：权重滑块实时重算总分、重排并高亮第一名）、`calendar`（只读的周/月日程，事件可选中并供同卡片公式读取）、`wizard`（多页问卷：上一步/下一步、进度指示，最后一页提交全部输入）与 `carousel`（横向滚动的卡片轮播）、`tabs`（标签页：每个面板是带 `label` 的 `stack` / `row`，一次只显示一个）、`accordion`（可折叠面板，标题常驻、展开才显示内容）与 `grid`（2–4 列网格，`stack` / `row` 子节点可用 `span` 跨列）、`image` / `gallery`（接受 https 来源或工作区内的图片路径，加载失败回退 `alt` 文本；工作区路径经 Host 读取，在 `ask_view` / `show_view` 卡片上可用，正文 `deepui` 围栏在宿主带上会话时同样可用，否则回退 `alt`）与 `beforeAfter`（前后对比滑块）；展示还有 `timeline`（1–12 条带时间的条目）、`tree`（最多 4 层、24 个节点的层级结构）、`kanban`（只读看板：1–5 列，每列最多 8 张卡片）与 `diff`（两段代码的逐行对比，标出新增与删除行）；展示还有 `entity`（人物 / 地点 / 产品 / 论文卡片：图片、评分、标签与来源，图片仅取自 https 来源，缺省或加载失败时显示占位）与 `mermaid`（直接绘制 Mermaid 图：运行时仅在卡片真的画图时才加载，源码无法解析时在卡片内给出可读错误，不影响卡片其余部分）；本地输入支持 `slider`、`number`、`choice`（支持单选、`multi: true` 多选复选框与 `allowCustom: true` 自定义补充输入）、`toggle`、`input`（单行/多行文本，可与 `length`、`contains` 等公式联动）、`rank`（拖拽或用上下按钮排序）、`range`（双滑块区间）、`rating`（星级或 0–10 分）、`date`（原生日期或日期区间）与 `likert`（多题共用同一量表）。
- **公式计算**：写作 `{ "=": "price * count" }`，支持四则运算、幂运算（`**` 与 `^`）、比较、条件表达式、内置常量（`PI`、`E`）与固定数学/聚合函数集（含面向多选数组的 `count`、`join`、`contains`），不执行任意 JavaScript。
- **可探索视图**：
  - `math`（Mafs）：在声明的 `domain` 与 `range` 内绘制坐标系，支持 1–8 个可拖动坐标点与最多 4 条曲线（`f(x)` 表达式，或 `parametric` 的 `x(t)` / `y(t)` 参数方程），并可绘制向量 `vectors`、着色区间 `intervals`，以及用 `panZoom: true` 开启平移与缩放；曲线与同卡片公式可实时读取各点坐标、本地控件与 `let` 变量。
  - `flow`（React Flow）：绘制声明的节点关系图，省略节点坐标时用 dagre 自动按拓扑分层排版（可用 `direction: "LR" | "TB"` 指定方向）并自适应四向连线，支持彩色、虚线与流动方向动画连线、连线粗细（`width`）、子图分组框（`groups`，节点可用 `group` 归属）、高亮节点、自动色调图例，以及平移、缩放、拖动节点排布和选中节点查看详情，选中结果可供同卡片读取（不支持新增、删除或连接节点）。
  - `map`（MapLibre）：显示声明的地点与路线，并在地图旁始终渲染无障碍地点列表；选中的地点同步供给同卡片读取。
- **同卡片联动**：输入控件变更以及数学点坐标、节点、地点或散点选择会立即驱动同卡片公式、指标与表格重算，无需再次请求模型，并一并写入可读回答。

### 元素级追问与划词浮层

- **「问这个」入口**：节点关系图的每个节点与当前选中节点、图表的当前数据点或类目（含表格视图的每一行）、表格的每一行、地图的每个地点与当前选中地点、数据探索的当前选区都带一个 **问这个** 按钮。按钮可用键盘聚焦触发，并有包含元素名称的可访问名称。点击只把带上下文的追问填入输入框，例如「关于 请求调用链 中的 API 网关（鉴权与限流）：」，由你确认后发送；输入框已有草稿时先询问替换或追加。上下文由卡片标题、元素名称与它的说明或数值拼成，各部分都有长度上限。
- **划词浮层**：在助手回复正文里选中文字后，浮层出现在选区旁，提供 **解释 / 画图 / 举例** 三个按钮；点击同样只把对应指令填入输入框（已有草稿时先询问）。

### 钉到看板与导出

- **钉到看板**：卡片标题栏的 **钉到看板** 把这张卡片固定到右侧栏的 Deep View 看板，钉住后按钮变为 **取消钉住**。看板是右侧栏里的一个标签页，也可以从侧栏引导页直接打开。
- **看板里的卡片**：被钉住的卡片保留自己的本地控件与公式联动，拖动滑块或改数字都会即时重算；带回答控件（`options`、`actions`、`submit`）的卡片在看板里只读，回答仍然回到它出现的位置提交。看板支持上移、下移与取消钉住。
- **刷新后恢复与上限**：看板按会话保存，刷新页面后原样恢复。数量与总体积都有上限，超限时钉住会被拒绝并说明原因，已钉住的卡片不受影响。跨会话看板暂未提供。
- **导出 PNG**：标题栏的 **导出 PNG** 把单张卡片导出为图片。图片按卡片声明的默认值重新绘制并跟随当前明暗主题，不包含你当前输入或已提交回答的值；依赖画布的互动视图（地图）在图片中以说明文字代替。
- **复制为 Markdown 表格**：卡片里有表格或图表时，标题栏出现 **复制为 Markdown 表格**，按当前值把卡片中的表格与图表数据复制成 Markdown 表格（图表复用它自己的「复制数据」数据源）。

### 回答、自动折叠与恢复

- **回答方式与复合问答**：支持 `options`（单击即答的快捷回复）、`actions`（`primary` / `secondary` / `danger` 按钮组，回答值是被点击按钮的值）与 `submit`，以及 `suggestions`（实质性回答末尾的 2–3 个追问芯片：点击后把该条的 `prompt` 填入输入框，由用户确认后再发送）、`quiz`（1–8 道自带正确答案的题目，逐题作答，答完在卡片内判分并给出解析）、`flashcard`（1–12 张可翻面的卡片，翻到背面再翻页，从最后一张提交）与 `stepper`（1–12 步推演，一次显示一步），也可在 `stack` 中组合多组单选/多选 `choice`、滑块、开关、`input` 文本框与 `submit` 一次性提交。`ask_view` 与 `show_view` 的直接提交在写入前由 Host 按声明的控件与当前 `revision` 校验；正文 `deepui` 卡片（以及在非阻塞 `show_view` 卡片中选择 **填入输入框**）会把回答格式化填入草稿（输入框已有草稿时会先询问替换或追加），从不静默发送。
- **已答自动折叠**：卡片完成回答或填入输入框后会自动收起为紧凑的单行摘要回执条，展示标题与已选摘要，点击即可随时展开查看完整详情或再次收起。
- **原地更新**：`show_view` 可携带 `view_id` 与上一版 `revision` 在原位置替换卡片为新版本；过期的 `revision` 或针对已替换、已关闭卡片的回答会被拒绝，不会覆盖最新状态。对由 `deepui-lang` 创建的卡片，更新时只发送变化的语句（例如 `step3 = Step("部署", "done")`）即可：Host 按语句名合并进原卡片的语句、丢弃写成 `name = null` 的语句，再重新编译并校验整张卡片。
- **恢复与只读**：直接提交的回答（含同步 `ask_view` 回执与异步跟进消息）以及可明确对应的输入框回答会在刷新或重新打开会话后随界面恢复；已回答过的卡片保持只读折叠回执状态。

## 主要限制

- **选用与渲染时机**：提示策略会引导模型主动选用界面，但不保证每次生成卡片，也不会强制所有回复使用可视化布局或改变普通 Markdown 的渲染。`deepui` 围栏写成逐行 `deepui-lang` 时会边写边渲染已通过校验的部分：读不懂且没有被引用的语句会被丢掉且不报错，只有未解析的名字会让写完的正文失败，报错行号标在引用该名字的语句上；整张卡片还没有任何可校验节点时仍显示安静的等待占位；常见的字段别名、字符串数字、缺省输入 ID 和多余展示字段会自动规范化，仍无法安全识别的声明会显示校验原因并保留原始代码供查看。
- **封闭原生控件**：不支持任意 JavaScript、HTML 或 `html` 组件；导出仅限单卡 PNG 与 Markdown 表格。`map` 仅接受坐标与路线（不支持自定义样式 URL、瓦片服务或 API Key），底图固定为 OpenFreeMap 的明暗两套样式并始终显示 OpenStreetMap 署名；`flow` 仅渲染声明的节点和连线（不支持自定义节点组件）。
- **看板与导出的边界**：看板按会话保存在宿主内存中，插件或宿主重启后清空，跨会话看板不在当前范围内。PNG 按声明默认值绘制，因此不会反映你当前的本地调节；依赖画布的互动视图在图片中以说明文字代替。导出需要浏览器能栅格化内嵌 HTML 的 SVG，失败时卡片会给出提示。
- **工具调用边界更新**：`show_view` 的活动更新以工具调用为边界，不会从其他长耗时工具内部流式推送进度，也不会改写历史工具结果。
- **会话与生命周期边界**：仅真人顶层会话或普通会话分叉中有效的 `ask_view` / `show_view` 可直接通过 Host 提交回答（委派子代理不能收集直接回答）。插件重启会清除内存中未决的待答状态，但已保存内容仍可在会话中查看。
- **卡片有效期与隐私**：待答卡片在提交回答或收到新的普通用户消息后关闭，已回答卡片变为只读，未提交的本地调节不会自动持久化。请勿使用界面收集密码、密钥或 token。
- **内联 HTML 卡片边界**：卡片只接受自包含片段——内联 `<style>` 与 `<script>`、内联 SVG 与 `data:` 图片；外部脚本与样式、`fetch` / `XMLHttpRequest`、远程图片与 `@import` 都会被卡片自身的 Content-Security-Policy 拦截。脚本异常、未处理的 `fetch` 拒绝，以及 `img` / `script` / 样式表加载失败会进入卡片错误条；`XMLHttpRequest` 与远程 `@import` 被拦截时不产生报告。内联事件处理器、`javascript:` URL 与 refresh `<meta>` 在渲染前就会被去掉。`deepui-html` 围栏正文上限 131072 个字符（按 JavaScript 字符串长度计算，不是 UTF-8 字节）：超限时截断显示、在错误条说明，且脚本不会执行；`show_widget` 的 `html` 参数超限时整次调用被拒绝，不渲染卡片。脚本只在围栏闭合或工具结果挂载后执行一次，之后同一张卡片不再重跑。`show_widget` 仅在面向用户的顶层会话可用，卡片也只在工具结果返回后出现。
- **画布预览边界与演进方向**：声明式 `deepui` / `show_view` 卡片入口依旧不执行任意 JavaScript 与 HTML。`show_canvas`（含内联卡片与侧栏面板）复用双层不透明 `Blob` + `sandbox="allow-scripts"` 隔离管线，零同源 HTTP 暴露面：仅打包直接相对引用的经典 `<script src>` 与 `<link rel="stylesheet">`，不支持本地 ES module 导入、CSS `url()`/`@import` 引用本地文件或 `fetch` 本地文件（后续若需原生支持多文件 ES Module 与流式媒体 `Range` 请求，可进一步评估参考 [liliMozi/showcard](https://github.com/liliMozi/showcard) §1.1 的实例级 Scope-Ticket 路径前缀与 Serve-Time Injection 架构）；声明 `<base href>` 的页面不会打包本地依赖，请避免该元素。关闭「显示代码工作视图」时回落为原生静态预览；`show_canvas` 仅面向用户的顶层会话可用。
- **沙箱 SDK 边界**：`dv.ask` 只填草稿、从不发送；`dv.answer` 只能回答当前会话里打开的待答卡片，没有可回答卡片或修订过期时会被拒绝；`dv.openSidebar` 仅对有侧栏目标的卡片（`show_canvas`）可用；卡片状态保存在宿主内存中，插件或宿主重启后清空；沙箱始终保持不透明源且不访问网络，未知或来源不明的消息会被宿主直接丢弃。
- **地图环境依赖**：底图固定为 OpenFreeMap 的明暗两套样式并始终显示 OpenStreetMap 署名，不接受其他样式源；离线、无 WebGL 或底图加载失败时，卡片会显示提示，下方的地点列表仍可正常选择。
- **追问入口的边界**：元素级「问这个」只在 Deep View 自己的卡片里出现（正文 `deepui` 卡片与 `ask_view` / `show_view` 卡片），沙箱 HTML 卡片请用 `dv.ask`。划词浮层依托宿主的正文选区能力，只覆盖已完成的助手回复正文；宿主同一时间只显示一个选区浮层，官方「引用」按钮会先占住划词手势，此时本插件的浮层改由在选中文字上点右键触发。Deep View 卡片内部的文字不属于宿主的可选区来源，卡片内不弹划词浮层。
- **体积与数量上限**：卡片载荷大小、组件数量与层级、曲线数、节点与连线数、数据行数及地点数均受上限限制，超限会被直接拒绝而不会静默截断。
- **外观随宿主适配**：主题配色与实际渲染取决于当前安装的 DSH Web Client。

## 署名

上游来源与第三方组件声明见 [NOTICE](NOTICE)。逐行流式 `deepui-lang` 词法、语法解析与语句合并核心移植自 [OpenUI Lang](https://github.com/thesysdev/openui)（MIT），画布静态凭据脱敏预检、`data-card-sizing` 双尺寸体制防自激及断链图片 `alt` 占位垫层的设计灵感参考了 [liliMozi/showcard](https://github.com/liliMozi/showcard)（Agent Showcard 1.0 规范），画布视觉与动效规则凝练自 [google-gemini/demolab](https://github.com/google-gemini/demolab)（Apache-2.0），内联卡片的流式 DOM diff 使用 [morphdom](https://github.com/patrick-steele-idem/morphdom)（MIT），均已登记在 [NOTICE](NOTICE)。

## 许可证

[Apache License 2.0](LICENSE)
