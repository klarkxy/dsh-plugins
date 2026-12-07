// The "Canvas visual and motion discipline" section is condensed from
// google-gemini/demolab skills/gemini-frontend-design/SKILL.md (commit
// 6a5e364114af46a31afd64f833a41e3d83271da6), Copyright Google LLC, licensed
// under the Apache License, Version 2.0: https://www.apache.org/licenses/LICENSE-2.0
// Changes: rewritten for single-file show_canvas sandbox pages and host theme
// tokens; model-specific palette corrections, image generation, and dev-server
// screenshot review are omitted.

export const DEEP_VIEW_SKILL_DESCRIPTION = 'Deep View extended reference for specialized components (tabs, accordion, grid, wizard, carousel, compare, decision, gauge, image/gallery, beforeAfter, calendar, timeline, tree, kanban, diff, entity, mermaid, rank, range, rating, date, likert, quiz, flashcard, stepper, and funnel/waterfall/histogram/boxplot/radar/heatmap/sankey/gantt charts), interactive math planes (math), geographic maps (map), composite answers, inline HTML cards (deepui-html / show_widget), the sandbox runtime SDK (window.dv) with its preset design system, and visual/motion rules for show_canvas pages. 中文：扩展原生组件与特种图表、交互数学图、地图、多选复合问答、内联 HTML 卡片、沙箱运行时 SDK（window.dv）与预置设计系统、show_canvas 页面排版动效规范参考。'

export const DEEP_VIEW_SKILL = `# Deep View extended reference

Everyday reply interfaces (\`stack\`, \`row\`, \`text\`, \`callout\`, \`metric\`, \`progress\`, \`steps\`, \`sources\`, \`table\`, core \`chart\`, \`flow\`, \`badge\`, \`slider\`, \`number\`, \`choice\`, \`toggle\`, \`input\`, \`options\`, \`actions\`, \`suggestions\`, \`submit\`) and the core \`deepui-lang\` / statement-patch rules are already supplied in the \`deep-view:reply-interface\` runtime context. Render specialized rich canvases, extended native components, composite multi-question answers, and sandboxed HTML cards directly from this incremental reference.

## Extended native components and specialized charts

All components below follow the same \`deepui-lang\` rules (one \`name = expression\` per line, positional arguments per table, trailing or single object literal for named props) and work in \`\`\`deepui fences as well as \`ask_view\` / \`show_view\` \`view\` arguments (as a Deep View Lang string, sending only the statements that changed when patching with \`view_id\` + \`base_revision\`).

| Component | Positional arguments |
|---|---|
| \`Rank(label, items)\` / \`RankItem(label, detail?)\` | \`RankItem\` ids are statement names |
| \`Range(label, min, max, value, step?, unit?)\` | value is \`[low, high]\` |
| \`Rating(label, max, value)\` | five stars is \`max: 5\`; to leave a leading argument out, write one props object instead |
| \`Date(label, value)\` | value is an ISO date or \`[start, end]\` |
| \`Likert(label, scale, questions)\` / \`Point(label, value?)\` / \`Question(label)\` | \`Question\` ids are statement names |
| \`Gauge(label, value, max?, tone?)\` | to leave the label out, write \`Gauge({ value: 72, max: 100 })\` |
| \`Compare(columns, caption?)\` / \`Candidate(label, highlight?, pros?, cons?, fit?, recommended?)\` | |
| \`Decision(label, options, criteria, { scores })\` / \`Alternative(label)\` / \`Criterion(label, weight)\` | \`Alternative\` and \`Criterion\` ids are statement names; \`scores\` is a named prop because a trailing object literal holds named props; to leave the label out, write \`Decision({ options: [...], criteria: [...], scores: {...} })\` |
| \`Image(src, alt, caption?)\` / \`Gallery(images, caption?)\` / \`Photo(src, alt, caption?)\` | |
| \`BeforeAfter({...})\` | object form only |
| \`Calendar({...})\` / \`Event(label, date, time?, tone?)\` | object form only; \`Event\` ids are statement names; the tone is neutral, accent, success, warn or bad |
| \`Wizard(label, children)\` / \`Carousel(label, children)\` | children are component names or calls, one page per child in a wizard; to leave the label out, write \`Wizard({ children: [page1, page2] })\` |
| \`Tabs(label, children)\` / \`Accordion(label, children)\` | every child is a labelled \`Stack\`/\`Row\`, one panel per child; to leave the label out, write \`Tabs({ children: [panel1, panel2] })\` |
| \`Grid(cols, children)\` | a labelled \`Stack\`/\`Row\` child may take \`{span: n}\`; to leave the column count out, write \`Grid({ children: [a, b] })\` |
| \`Timeline(items, caption?)\` / \`Milestone(label, time?, detail?, tone?)\` | |
| \`Diff(original, modified, language?, caption?)\` | |
| \`Tree({...})\` / \`Kanban({...})\` / \`Entity({...})\` | object form only |
| \`Mermaid(code, caption?)\` | |
| \`Flashcard(label, cards, caption?)\` / \`Card(front, back, detail?)\` | to leave the label out, write \`Flashcard({ cards: [c1, c2] })\` |
| \`Stepper(label, items, caption?)\` / \`Stage(label, detail?, tone?)\` | to leave the label out, write \`Stepper({ items: [s1, s2] })\` |
| \`Quiz({...})\` | object form only |
| \`Chart("boxplot", { boxes })\` / \`Box(label, min, q1, median, q3, max)\` | box plot takes boxes as named props instead of categories and series |
| \`Chart("sankey", { links })\` / \`Chart("gantt", { tasks })\` | these kinds take their own named props instead of categories and series |
| \`Math({...})\` / \`Map({...})\` | object form only; props documented below |

### Extended named props, tones and limits

Per-component tones for extended components: \`Gauge\` takes \`good | warn | bad | accent\`; a calendar \`Event\`, \`Timeline\` \`Milestone\`, \`Tree\` node, \`Kanban\` column or card, gantt task, and \`Stepper\` \`Stage\` take \`neutral | accent | success | warn | bad\`.

- **Images**: an \`Image\` / \`Gallery\` source is an \`https\` address or a relative image path inside the workspace; \`beforeAfter\` still takes https only.
- **Tabs / Accordion / Grid**: \`Tabs(label, children)\` and \`Accordion(label, children)\` take 2 to 8 panels, every child a labelled \`Stack\` / \`Row\`; \`tabs\` shows one panel at a time and \`accordion\` keeps every header visible and folds its panel. \`Grid(cols, children)\` lays its children out in 2 to 4 columns, and a \`Stack\` / \`Row\` child may take \`{span: 1..cols}\` to span several of them.
- **Timeline / Tree / Kanban**: \`Timeline(items, caption?)\` takes 1 to 12 \`Milestone(label, time?, detail?, tone?)\` entries in order. A \`Tree\` takes \`items: [{label, detail?, tone?, children?}]\` with at most 4 levels, 24 nodes, at most 8 roots and 8 children per node. A \`Kanban\` takes \`columns: [{label, tone?, cards: [{label, detail?, tone?}]}]\`, a read-only board of 1 to 5 columns with at most 8 cards each.
- **Diff / Entity / Mermaid**: \`Diff(original, modified, language?, caption?)\` compares two snippets of at most 120 lines and at most 4000 characters each and marks the added and removed lines. An \`Entity\` is a person, place, product or paper card taking \`{label, subtitle?, summary?, image?: {src, alt}, rating?: {value, max?}, tags?, sources?, caption?}\`: its picture comes from an \`https\` address only and a card without one shows a placeholder, it takes at most 8 tags and at most 6 \`Source(label, url)\` sources, and a rating takes a \`max\` of 1 to 10 with a \`value\` from 0 to that max. \`Mermaid(code, caption?)\` draws a Mermaid diagram from its own source, at most 4000 characters; the runtime loads only when a card actually draws one, and a source Mermaid cannot parse shows a readable error inside the card instead of failing it.
- **Quiz / Flashcard / Stepper**: a \`Quiz\` takes \`questions: [{id, label, options: [{label, value?}], answer, explanation?}]\`, 1 to 8 graded questions with 2 to 6 options each; the card marks a pick against the answer it declared and shows the explanation once settled. \`Flashcard(label, cards, caption?)\` takes 1 to 12 \`Card(front, back, detail?)\` cards: flip to see the back, step through, and submit from the last one. \`Stepper(label, items, caption?)\` takes 1 to 12 \`Stage(label, detail?, tone?)\` stages of a walkthrough, one at a time.
- **Extended chart kinds**: \`funnel\`, \`waterfall\` and \`histogram\` take one series whose \`values.length\` matches \`categories.length\` (a \`funnel\` or \`histogram\` series takes values from 0 up; a \`waterfall\` series holds deltas whose bars carry the running total; \`histogram\` and \`waterfall\` also take \`target\` / \`annotations\`). \`boxplot\` takes \`{boxes}\`. \`radar\` takes 3 to 8 axes and at most 3 series (each value from 0 up). \`heatmap\` takes at most 8 rows and 12 columns (each series is a row with values from 0 up). \`sankey\` takes \`{links: [{source, target, value}]}\` with 2 to 24 links over 2 to 12 distinct nodes (each value above 0). \`gantt\` takes \`{tasks: [{label, start, end, detail?, tone?}]}\` with 1 to 20 bars on a date axis whose ISO \`start\` is on or before its \`end\`.

## Specialized rich canvases

- **Interactive math (\`math\`)**: \`plot = Math({id: "plot", mathPoints: [{id: "a", label: "A", x: 1, y: 2}], curves: [{label: "f(x)", expression: "aX * x^2 + sin(PI * x)"}], domain: [min, max], range: [min, max], caption: "..."})\`.
  - Requires 1–8 \`mathPoints\` and at most 4 \`curves\`.
  - Each point \`p\` publishes live \`pX\` and \`pY\` numeric bindings to formulas and curve expressions; \`x\` is the curve's free variable. Curves can also read any slider/input \`id\` (above or below the plot) and outermost \`let\` names.
  - A curve may be parametric instead of \`y = f(x)\`: \`{label: "Circle", parametric: {x: "cos(t)", y: "sin(t)", t: [0, 6.28]}}\` (\`t\` defaults to one full turn).
  - \`vectors: [{from: [x, y], to: [x, y], label?}]\` draws arrows, \`intervals: [{from, to, label?}]\` shades x bands, and \`panZoom: true\` lets the reader pan and zoom the plane.
- **Linked scatter (\`chart\` with \`kind: "scatter"\`)**: \`plot = Chart("scatter", {id: "plot", data: [{day: 1, cost: 12, team: "A"}], xKey: "day", yKey: "cost", colorKey: "team", select: "point"})\`.
  - Accepts 1–200 flat scalar rows with \`[A-Za-z_][A-Za-z0-9_]*\` field keys; \`xKey\` and \`yKey\` must hold finite numbers.
  - \`"point"\` (default) exposes an array of selected category values (\`colorKey ?? xKey\`), usable with \`count(id)\` or \`join(id)\`; \`"interval"\` exposes an object keyed by the field names \`xKey\` and \`yKey\` point at, each holding \`[low, high]\`: with the example above that is \`{day: [1, 3], cost: [10, 40]}\`, never the literal keys \`xKey\` / \`yKey\`. Use a plain \`chart\` when static bars or lines suffice.
- **Places and routes (\`map\`)**: \`route = Map({id: "route", locations: [{id: "beijing", label: "北京", detail: "起点", coordinates: [116.4, 39.9]}], routes: [{label: "高铁", coordinates: [[116.4, 39.9], [117.2, 39.1]]}], center: [lng, lat], zoom: 0..22, caption: "..."})\`.
  - Coordinates are \`[longitude, latitude]\` (1–60 public, non-sensitive locations, up to 8 routes). Exposes the selected location \`id\` (or \`""\` when unselected), with an accessible location list rendered below the world basemap.

## Composite multi-select answers, \`ask_view\` vs \`show_view\` & view revisions

- **\`submit\`**: \`send = Submit({id: "send", label: "提交配置"})\` — submits all current local input values (\`slider\`, \`number\`, \`choice\` including \`{multi: true}\` / \`{allowCustom: true}\`, \`toggle\`, \`input\`, \`rank\`, \`range\`, \`rating\`, \`date\`, \`likert\`, \`math\`, \`flow\`, \`map\`, \`calendar\`, scatter \`chart\`) in one validated action.

Choose \`ask_view\` when your current turn needs the user's answer before continuing (the card docks above the composer and resolves \`ask_view\` directly with \`status: "answered"\`, \`values\`, and \`answer\`; if the user clicks "Continue first", \`ask_view\` resolves immediately with \`status: "pending"\` while leaving the card open for an asynchronous reply). Choose \`show_view\` for live progress updates (\`view_id\` + \`base_revision\`) or optional non-blocking cards at the end of a turn. When a card cannot express a standalone page, write the \`.html\` file and call \`show_canvas\` with \`surface: "sidebar"\`. Each session keeps one active answer card at a time; a new ordinary user message supersedes an unanswered card.

## Canvas visual and motion discipline

Apply these rules to every \`show_canvas\` page, inline card or sidebar:

- **Match the first view to the page type**: dashboards, analysis tools, documents, data views, and inline cards open directly on their core content or interactive workspace. Reserve a distinctive hero for full showcase or feature pages, and compose it for that subject instead of a stock 50/50 text-and-image split with a KPI strip underneath.
- **Use host theme tokens first**: take colors from the bridged official \`--dsw-*\` tokens (\`--dsw-alias-bg-base\`, \`--dsw-alias-bg-layer-1\`, \`--dsw-alias-label-primary\`, \`--dsw-alias-label-secondary\`, \`--dsw-alias-border-l2\`, \`--dsw-alias-brand-primary\`, \`--dsw-alias-state-*-primary\`) with fallbacks that respect the bridged \`color-scheme\`, so light and dark themes both keep WCAG AA contrast (4.5:1 for body text).
- **Typography**: use at most 2 font families and 3 type sizes (title, body, small supporting text; 4 for dense data tables). Set \`font-variant-numeric: tabular-nums\` on numbers and stat columns instead of adding a monospace font, and keep first-view text at 13px or larger.
- **Plain structure**: start each section directly with its \`<h1>\` or \`<h2>\`. Leave out eyebrow labels above headings, non-interactive decorative pills and tags, cards nested inside cards, decorative \`01\`/\`02\` numbering, and fake \`LIVE\` or \`SCROLL\` indicators. Status badges are allowed when they carry real meaning (for example a risk level or live health state). Give each content area at most one primary call to action, and present mode or filter switches as a segmented toggle, tabs, radio group, or \`<select>\`.
- **Motion hygiene**: keep interactive transitions at 140–240ms with an ease-out curve, list the transitioned properties explicitly (such as \`transform\` and \`opacity\`; avoid \`transition: all\`), and always include a \`@media (prefers-reduced-motion: reduce)\` rule that removes or shortens nonessential motion. Ambient looping motion is allowed only when it encodes data flow or live state, and it must also stop under reduced motion.

## Inline HTML card rules (\`\`\`deepui-html fence and \`show_widget\`)

An inline HTML card is a fragment, not a page: it runs in a sandboxed frame that already carries the host theme, sizes itself to its content, and has no network access. A \`\`\`deepui-html fence streams into the card while you write it; \`show_widget\` mounts the same finished card when its result returns. Apply the canvas rules above plus these:

- **Fragment only**: write the body content (\`<div>\`, \`<svg>\`, \`<style>\`, \`<script>\`) without \`<html>\`, \`<head>\` or \`<body>\`; a full document is accepted, but its wrapper tags are dropped.
- **Self-contained**: inline \`<style>\` and \`<script>\` only. External scripts and stylesheets, \`fetch\` / \`XMLHttpRequest\`, remote images and \`@import\` are blocked by the card's Content-Security-Policy. Script exceptions, unhandled \`fetch\` rejections, and \`img\` / \`script\` / stylesheet load failures reach the card's error bar; \`XMLHttpRequest\` and remote \`@import\` are blocked silently, with no report. Inline SVG and \`data:\` images are fine.
- **No inline handlers**: inline event-handler attributes (for example \`onclick\` or \`onerror\`), \`javascript:\` URLs and refresh \`<meta>\` tags are stripped before anything renders, so put the behaviour in the final script.
- **Static first, script last**: a \`\`\`deepui-html fence renders the HTML that has arrived while you write it and runs every \`<script>\` once, after the fence closes; \`show_widget\` mounts the card when its result returns and runs its scripts once at that mount. Build the DOM statically, give scripted elements stable \`id\`s, and keep all behaviour in one script at the end. The document is already loaded when that script runs, so execute setup code directly rather than waiting on \`DOMContentLoaded\` or \`window.onload\`.
- **Theme tokens**: take colours from the bridged official \`--dsw-*\` tokens with \`color-scheme\`-aware fallbacks (for example \`var(--dsw-alias-label-primary)\`), so the card follows the host light and dark theme.
- **Intrinsic height**: the frame sizes itself to its content (\`data-card-sizing="content"\`), so use intrinsic heights and \`max-width: 100%\`; avoid \`100vh\` / \`100dvh\` and other viewport units.
- **Motion and accessibility**: keep transitions in the 140–240ms ease-out range with explicit properties, stop non-essential motion under \`@media (prefers-reduced-motion: reduce)\`, keep body text at 13px or larger with WCAG AA contrast, label interactive controls, and never trap focus.

## Sandbox runtime SDK (\`window.dv\`) and preset design system

Every sandboxed page — a \`show_canvas\` file, a \`deepui-html\` fence body and a \`show_widget\` fragment — already has \`window.dv\` and a preset stylesheet. Both are bundled into the frame: nothing is fetched, so a card works offline and no CDN is ever needed. Use them instead of hand-rolling host plumbing or palettes.

- **\`dv.ask(text)\`** → \`Promise<{status: "filled" | "conflict"}>\`: puts a follow-up into the composer draft and never sends it. An empty draft is filled directly; a draft that already exists shows the shared replace / append choice under the card so the user decides. Rejects when the composer cannot take a draft.
- **\`dv.answer(action, values, options?)\`** → \`Promise<{answered: true, viewId, revision}>\`: submits an answer to the session's open Deep View card through the same Host validation the native cards use. It rejects with \`not-answerable\` when no card is open, \`stale\` when the revision is outdated, and \`invalid\` when the values do not match the card's controls. Pass \`options.viewId\` / \`options.revision\` to target one specific revision.
- **\`dv.state\` / \`dv.setState(patch)\`**: card-level state, shallow-merged and kept per session on the Host, so it survives a reload. \`dv.state\` is a copy; \`dv.setState\` resolves to the merged state and rejects with \`too-large\` above 8 KiB. Keep it to UI state (selected tab, filter, draft input), never to content.
- **\`dv.theme\` / \`dv.onThemeChange(cb)\`**: \`{scheme: "light" | "dark", tokens: {"--dsw-alias-bg-base": "…"}}\` read from the bridged host theme. The callback fires on every host theme change and returns an unsubscribe function.
- **\`dv.openSidebar()\`** → \`Promise<{opened: true}>\`: asks the Host to expand this card in the right sidebar. It rejects with \`unavailable\` when the card has no sidebar target, which is the case for an inline fence or \`show_widget\` card.
- **\`dv.reportError(error)\`**: adds a message to the card's error bar; it never throws. Uncaught errors and \`console.error\` already arrive there.

Preset stylesheet: wrap the card content in \`<div class="dvui-root">\` to opt in. Available classes: layout \`dv-stack\`, \`dv-row\`, \`dv-grid\`; surface \`dv-card\` (+ \`dv-card-flat\`); text \`dv-title\`, \`dv-heading\`, \`dv-meta\`, \`dv-muted\`, \`dv-num\`; \`dv-badge\` (+ \`-info\`, \`-success\`, \`-warn\`, \`-error\`); \`dv-btn\` (+ \`-primary\`, \`-ghost\`); \`dv-tabs\` with \`dv-tab\` (set \`aria-selected="true"\` on the active tab); \`dv-table\`; \`dv-metric\` with \`dv-metric-value\`; \`dv-callout\` (+ \`-success\`, \`-warn\`, \`-error\`); \`dv-progress\` with \`dv-progress-bar\`. Every colour comes from the bridged official \`--dsw-*\` tokens, so light and dark both work without writing a palette. Prefer these classes over hand-written CSS and keep bespoke styles for what they do not cover; label interactive controls and never trap focus.

## Worked examples

A multi-input budget calculator with \`let\` bindings and \`choice\`:

\`\`\`deepui
title = "云资源月度预算"
root = Stack([tier, nodes, hours, cost])
tier = Choice("规格档位", [Option("标准版", 1), Option("高性能版", 1.6)], 1)
nodes = Slider("节点数", 1, 16, 4, 1, "个")
hours = Slider("日均运行时长", 1, 24, 12, 1, "小时")
total = round(nodes * hours * 0.8 * tier, 0)
cost = Metric("预计日成本", total, "元", "accent")
\`\`\`

A composite multi-question answer combining multi-select \`choice\` with a custom option, a single \`choice\`, \`input\` notes and one \`submit\`:

\`\`\`deepui
title = "技术方案确认"
root = Stack([features, env, summary, note, send])
features = Choice("需要启用的模块（可多选）", [Option("增量缓存", "cache"), Option("审计日志", "audit"), Option("自动回滚", "rollback")], ["cache"], {multi: true, allowCustom: true, customPlaceholder: "补充其他模块"})
env = Choice("目标部署环境", [Option("预发环境", "staging"), Option("生产环境", "prod")], "staging")
summary = Text("当前已选 " + count(features) + " 个模块", {tone: "muted"})
note = Input("补充约束", "可选填写窗口期或兼容要求")
send = Submit("提交配置")
\`\`\`

An interactive parabola whose curvature follows draggable point A and slider \`offset\`:

\`\`\`deepui
title = "二次函数探索"
root = Stack([plot, offset, tiles])
plot = Math({id: "plot", mathPoints: [{id: "a", label: "A", x: 1, y: 2}], curves: [{label: "f(x)", expression: "aX * x^2 + offset"}], domain: [-5, 5], range: [-6, 10]})
offset = Slider("常数项截距", -4, 4, 0, 0.5)
tiles = Row([coefficient, value])
coefficient = Metric("二次项系数", fixed(aX, 2))
value = Metric("f(2) 当前值", fixed(aX * 2^2 + offset, 2), {tone: "good"})
\`\`\`

A two-stop route whose selected location feeds a formula:

\`\`\`deepui
title = "行程地图"
root = Stack([route, picked])
route = Map({id: "route", center: [116.4, 39.9], zoom: 10, locations: [{id: "beijing", label: "北京", detail: "起点", coordinates: [116.4, 39.9]}, {id: "tianjin", label: "天津", coordinates: [117.2, 39.1]}], routes: [{label: "高铁", coordinates: [[116.4, 39.9], [117.2, 39.1]]}]})
picked = Text("已选地点：" + route)
\`\`\`

An optional next-step picker at the end of a reply (single-click quick replies):

\`\`\`deepui
root = next
next = Options([Option("生成隔离验收脚本", "输出可直接运行的 Playwright 测试用例"), Option("查看完整配置项", "展开高级参数与默认值表")])
\`\`\`

A confirmation as a button group whose answer is the clicked value:

\`\`\`deepui
root = Stack([question, plan])
question = Text("是否按这组参数继续生成迁移计划？")
plan = Actions([Action("继续生成", "go", "primary"), Action("暂不继续", "hold", "secondary")])
\`\`\`
`
