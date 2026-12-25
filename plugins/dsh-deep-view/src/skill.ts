// The "Canvas visual and motion discipline" section is condensed from
// google-gemini/demolab skills/gemini-frontend-design/SKILL.md (commit
// 6a5e364114af46a31afd64f833a41e3d83271da6), Copyright Google LLC, licensed
// under the Apache License, Version 2.0: https://www.apache.org/licenses/LICENSE-2.0
// Changes: rewritten for single-file show_canvas sandbox pages and host theme
// tokens; model-specific palette corrections, image generation, and dev-server
// screenshot review are omitted.

export const DEEP_VIEW_SKILL_DESCRIPTION = 'Deep View incremental reference for rich interactive components (when conditional visibility, State & Action local state, currency/compact formulas, Math planes, Map views, Flow groups & styled edges, scatter Chart point selection, Tabs, workspace Image embedding, composite ask_view / Submit inputs), inline HTML cards (deepui-html FOUC-free streaming, height hints, adaptive SVG color classes, standalone HTML export), show_canvas visual/motion guidelines, and the sandbox runtime SDK (window.dv getState/setState/ask) with its .dvui-root preset design system. 中文：when 条件显示、State/Action 本地状态按钮、currency/compact 格式化、Math 交互数学图、Map 地图、Flow 分组连线、散点图点击筛选、Tabs、工作区图片嵌入、复合问答与内联 HTML 卡片（deepui-html / show_canvas）、自适应 SVG 语义色、window.dv SDK 与预置样式参考。'

export const DEEP_VIEW_SKILL = `# Deep View incremental reference

Core reply rules and the 24-component signature table are supplied in \`deep-view:reply-interface\`. Use this reference for detailed schemas, dynamic local state (\`when\` / \`State\` / \`Action\`), rich interactive canvases, composite answer workflows, inline HTML cards, and \`show_canvas\` design rules.

## Detailed native schemas & limits

| Component | Arguments & notes |
|---|---|
| \`Tabs(label, children)\` | 2–8 labelled \`Stack\`/\`Row\` panels; omit label via \`Tabs({ children: [p1, p2] })\` |
| \`Image(src, alt, caption?)\` | \`src\` is a workspace-relative image path (read from session workspace) or \`https\` URL |
| \`Action(label, { set, tone? })\` | local state/input mutation button (\`set\`: 1–16 targets, \`tone\`: \`neutral\\|primary\\|accent\\|warn\\|bad\`, optional \`when\`); never triggers reply |
| \`Chart("scatter", { ... })\` | object form: \`{ id, data, xKey, yKey, colorKey?, select?: "point" }\` (1–200 flat scalar rows) |
| \`Math({ ... })\` | object form only: \`{ id, mathPoints, curves?, vectors?, intervals?, domain?, range?, panZoom?, caption? }\` |
| \`Map({ ... })\` | object form only: \`{ id, locations, routes?, center?, zoom?, caption? }\` |

- **Conditional visibility (\`when\`), local state (\`State\`), & mutation (\`Action\`)**:
  - \`when?: boolean | expr\` works on all 24 components (including \`Tabs\` panels and inline \`Table\` \`Badge\` cells). When falsy, the node is hidden while declared input defaults and state stay in scope so formulas never break.
  - \`state = State({ k: scalar, ... })\` (or \`{ state: { ... } }\` on root \`Stack\`/\`Row\`) declares up to 32 safe-identifier scalar keys; names cannot collide with input ids or \`let\` bindings, survive streaming updates once modified, and are excluded from \`Submit\`/\`Options\` answer payloads.
  - \`Action(label, { set, tone?, when? })\` mutates 1–16 declared \`state\` keys or editable inputs (\`Slider\`, \`Number\`, single \`Choice\`, \`Toggle\`, non-\`readOnly\` \`Input\`, \`Flow\`, \`Map\`, \`Math\` point coords). All \`set\` expressions read from a single pre-click snapshot (supporting atomic swaps like \`{ a: b, b: a }\`), clamp bounded numeric targets, and reject \`let\`, \`readOnly\` inputs, \`Submit\`/\`Options\` ids, and unknown keys. Cards with only \`State\`/\`Action\` stay local (\`interactive: false\`).
- **Formatting formulas**: \`currency(value, code?)\` formats via \`en-US\` ISO currency (default \`"USD"\`, e.g. \`currency(1234.5)\` -> \`"$1,234.50"\`, \`currency(99, "EUR")\` -> \`"€99.00"\`); \`compact(value, digits?)\` formats K/M/B/T notation with trailing-zero trimming (default \`1\`, e.g. \`compact(1200)\` -> \`"1.2K"\`, \`compact(3400000)\` -> \`"3.4M"\`).

- **Table formats & options**: up to 8 \`Col\` columns and 50 rows; cells accept inline Markdown, numbers, booleans, formulas, or \`Badge(...)\`. Column \`format\`: \`number\`, \`currency\` (with ISO \`currency\`), \`percent\`, \`badge\`, \`bar\`, or \`sparkline\` (2–40 numbers). Supports \`{ sortable: true, highlightRows: [0], freezeFirstColumn: true }\`.
- **Charts (9 SVG kinds)**:
  - \`bar\`, \`hbar\`, \`line\`, \`area\`, \`sparkline\`: categorical series; \`{ stacked: true }\` stacks \`bar\` / \`area\`; \`Series(..., { type: "line" })\` overlays a line on bars.
  - \`donut\`: single series matching \`categories.length\`.
  - \`histogram\`, \`waterfall\`: single series matching \`categories.length\` (\`histogram >= 0\`; \`waterfall\` carries running totals from deltas). Value-axis charts (\`bar\`, \`hbar\`, \`line\`, \`area\`, \`histogram\`, \`waterfall\`) support \`{ target, annotations: [{ label, value?, category? }] }\`.
  - \`scatter\`: native SVG scatter plot with click-to-select categories (\`colorKey ?? xKey\`); double-click or click again to toggle selection. Bound array works with \`count(id)\` / \`join(id, ", ")\`. \`xKey\` and \`yKey\` must hold finite numbers and keys match \`[A-Za-z_][A-Za-z0-9_]*\`.
- **Flow groups & edges**: omit \`x\` / \`y\` for layered auto-layout; \`{ direction: "LR" | "TB", groups: [{ id, label, nodes }] }\` (group \`id\` matches \`[A-Za-z_][A-Za-z0-9_]*\` and must not collide with node ids; \`Node\` also accepts \`{ group, detail, tone, emphasis }\`). \`Edge\` accepts \`{ label, tone, style: "solid" | "dashed" | "dotted", flow: "forward" | "reverse" | "none", width: 1..6 }\`.

## Specialized interactive canvases

- **Interactive math (\`math\`)**:
  - 1–8 \`mathPoints\` (\`{ id, label, x, y }\`) and 0–4 \`curves\` (\`{ label, expression }\` or \`{ label, parametric: { x, y, t?: [start, end] } }\`).
  - Each draggable point \`p\` exposes \`pX\` and \`pY\` to formulas and curve expressions alongside sliders/inputs and outermost \`let\` bindings. Supports \`vectors: [{ from: [x, y], to: [x, y], label? }]\`, \`intervals: [{ from, to, label? }]\`, and \`panZoom: true\`.
- **Geographic map (\`map\`)**:
  - \`locations\`: 1–60 \`{ id, label, detail?, coordinates: [lng, lat] }\` using \`[longitude, latitude]\`; up to 8 \`routes: [{ label, coordinates: [[lng, lat], ...] }]\`.
  - Publishes the selected location \`id\` (or \`""\`) to formulas and renders an accessible location list beneath the basemap.

## Composite \`ask_view\` / \`show_view\` answers

- **\`Submit\`**: \`send = Submit("提交配置")\` packages all current local inputs (\`Slider\`, \`Number\`, \`Choice\` including \`{ multi: true }\` / \`{ allowCustom: true }\`, \`Toggle\`, \`Input\`, \`Math\`, \`Flow\`, \`Map\`, scatter \`Chart\`) into one validated answer.
- **\`ask_view\` vs \`show_view\`**: use \`ask_view\` when your turn requires the user's answer before continuing (suspends in composer dock until submitted or downgraded via "Continue first" to \`pending\`). Use \`show_view\` for non-blocking live progress cards (\`view_id\` + \`base_revision\`, sending only changed DSL lines) or optional end-of-turn cards. One active answer card exists per session; a new ordinary user message supersedes it.

## Canvas visual and motion discipline (\`show_canvas\` & \`deepui-html\`)

- **First-view clarity**: dashboards, tools, charts, and inline cards open directly on their content or controls. Skip decorative eyebrow labels, nested cards-inside-cards, decorative \`01\`/\`02\` numbering, and fake status indicators.
- **Host theme tokens**: style with bridged \`--dsw-*\` tokens (\`--dsw-alias-bg-base\`, \`--dsw-alias-bg-layer-1\`, \`--dsw-alias-label-primary\`, \`--dsw-alias-label-secondary\`, \`--dsw-alias-border-l2\`, \`--dsw-alias-brand-primary\`, \`--dsw-alias-state-*-primary\`) with \`color-scheme\`-respecting contrast (WCAG AA >= 4.5:1 contrast). Add \`fill="none"\` on open SVG strokes.
- **Typography & layout**: at most 2 font families and 3 type sizes (13px+ body). Use \`font-variant-numeric: tabular-nums\` on stats/tables. Use \`@media (prefers-reduced-motion: reduce)\` and keep transitions in \`140–240ms ease-out\` with explicit properties (avoid \`transition: all\`).
- **Inline \`deepui-html\` & \`show_canvas\` packing**:
  - For \`deepui-html\`, emit \`<style>\` first, then body markup (\`<div class="dvui-root">\`, \`<svg>\`), then trailing \`<script>\`. While streaming, an unclosed \`<style>\` holds first paint hidden until \`</style>\` arrives (FOUC-free); plain HTML without \`<style>\` streams immediately. Add \`<meta name="dv-height" content="360">\` in the fragment or \`height=360\` on the opening fence (\`\`\`deepui-html height=360) to reserve initial height (clamped to \`80..1200\` px) before live resize settles.
  - Self-contained only: external URLs, \`fetch\`, \`XMLHttpRequest\`, \`@import\`, \`javascript:\` URLs, and refresh \`<meta>\` tags are blocked/stripped; scripts and inline handlers run once after the fence closes. Inline SVG and \`data:\` URLs work. Completed non-oversized inline cards provide a **Download HTML** button that exports a standalone offline \`.html\` snapshot with the current theme tokens and preset stylesheet (no bridge scripts or nonces).
  - Size inline cards intrinsically (\`data-card-sizing="content"\`, \`max-width: 100%\`, no \`100vh\`). For workspace pages via \`show_canvas\`, direct relative classic \`<script src="*.js">\`, \`<link rel="stylesheet" href="*.css">\`, and static \`<img src="./...">\` files pack automatically; avoid \`<script type="module">\` relative imports.

## Sandbox runtime SDK (\`window.dv\`) and \`.dvui-root\` stylesheet

Both \`show_canvas\` and \`deepui-html\` embed \`window.dv\` and preset styles offline:

- **\`dv.ask(text, state?)\`** -> \`Promise<{ status: "filled" | "conflict" }>\`: fills the composer draft without sending (asks replace/append if non-empty). Optional plain-object \`state\` (<= 4 KB, prototype-safe) appends a compact \`[Context]\` summary block.
- **\`dv.getState()\` / \`dv.setState(patch)\`** -> \`Promise<Record<string, unknown>>\`: reads or shallow-merges per-card prototype-safe JSON plain-object state (depth <= 16, <= 32 KB). Preserved across \`show_canvas\` hot-reloads after \`edit\`.
- **\`dv.theme\` / \`dv.onThemeChange(cb)\`**: \`{ scheme: "light" | "dark", tokens: Record<string, string> }\`; returns an unsubscribe callback.
- **\`dv.openSidebar()\`** -> \`Promise<{ opened: true }>\`: focuses/opens a \`show_canvas\` card in the right sidebar (rejects with \`unavailable\` inside inline fences).
- **\`dv.reportError(error)\`**: pushes a diagnostic to the card's error bar without throwing.

Opt into the preset design system by wrapping content in \`<div class="dvui-root">...\</div>\`: \`dv-stack\`, \`dv-row\`, \`dv-grid\`, \`dv-card\` / \`dv-card-flat\`, \`dv-title\`, \`dv-heading\`, \`dv-meta\`, \`dv-muted\`, \`dv-num\`, \`dv-badge\` (\`-info\`, \`-success\`, \`-warn\`, \`-error\`), \`dv-btn\` (\`-primary\`, \`-ghost\`), \`dv-tabs\` / \`dv-tab[aria-selected="true"]\`, \`dv-table\`, \`dv-metric\` / \`dv-metric-value\`, \`dv-callout\` (\`-success\`, \`-warn\`, \`-error\`), \`dv-progress\` / \`dv-progress-bar\`.

For dark/light adaptive SVG diagrams and semantic HTML chips (zero hex literals, built from bridged \`--dsw-*\` tokens + \`color-mix()\`), apply \`.dv-c-blue\`, \`.dv-c-green\`, \`.dv-c-amber\`, \`.dv-c-red\`, \`.dv-c-purple\`, \`.dv-c-teal\`, or \`.dv-c-gray\` alongside SVG helpers \`.dv-svg-label\`, \`.dv-svg-sub\`, and \`.dv-svg-edge\`.

## Worked examples

Local state, conditional visibility, \`Action\`, \`currency\`, and \`compact\`:
\`\`\`deepui
title = "云端方案测算"
state = State({ annual: false, discount: 0.8 })
root = Stack([Row([seats, togglePlan, resetBtn]), savings, Row([cost, capacity])])
seats = Slider("席位数", 5, 200, 20, 5, "人")
togglePlan = Action("切换年付/月付", { set: { annual: annual ? false : true }, tone: "primary" })
resetBtn = Action("重置默认", { set: { seats: 20, annual: false }, tone: "neutral" })
savings = Callout("年付方案立省 20%", "good", { when: annual })
unit = annual ? 20 * discount : 20
cost = Metric("月均费用", currency(seats * unit, "USD"), { tone: "accent" })
capacity = Metric("月请求额度", compact(seats * 50000), "次")
\`\`\`

Interactive math exploration (\`Math\` + \`Slider\` + \`Metric\`):
\`\`\`deepui
title = "二次函数探索"
root = Stack([plot, offset, Row([coef, val])])
plot = Math({id: "plot", mathPoints: [{id: "a", label: "A", x: 1, y: 2}], curves: [{label: "f(x)", expression: "aX * x^2 + offset"}], domain: [-5, 5], range: [-6, 10]})
offset = Slider("常数截距", -4, 4, 0, 0.5)
coef = Metric("二次项系数", fixed(aX, 2))
val = Metric("f(2)", fixed(aX * 4 + offset, 2), {tone: "good"})
\`\`\`

Workspace image & scatter click filter:
\`\`\`deepui
title = "构建产物与耗时分布"
root = Stack([preview, plot, picked])
preview = Image("docs/perf-flamegraph.png", "构建火焰图", "来自工作区 docs/perf-flamegraph.png")
plot = Chart("scatter", {id: "plot", data: [{size: 120, ms: 42, pkg: "core"}, {size: 380, ms: 95, pkg: "map"}], xKey: "size", yKey: "ms", colorKey: "pkg"})
picked = Text("已选分类数：" + count(plot), {tone: "muted"})
\`\`\`

Multi-question \`ask_view\` confirmation (\`Choice\` + \`Input\` + \`Submit\`):
\`\`\`deepui
title = "发布参数确认"
root = Stack([targets, env, note, send])
targets = Choice("发布目标", [Option("构建产物", "dist"), Option("文档站点", "site")], ["dist"], {multi: true, allowCustom: true})
env = Choice("目标环境", [Option("预发布", "staging"), Option("生产", "prod")], "staging")
note = Input("备注", "可选填写变更说明")
send = Submit("提交配置")
\`\`\`

Interactive geographic route (\`Map\`):
\`\`\`deepui
title = "站点路线"
root = Stack([route, selected])
route = Map({id: "route", center: [116.4, 39.9], zoom: 8, locations: [{id: "bj", label: "北京", coordinates: [116.4, 39.9]}, {id: "tj", label: "天津", coordinates: [117.2, 39.1]}], routes: [{label: "城际", coordinates: [[116.4, 39.9], [117.2, 39.1]]}]})
selected = Text("当前站点：" + route)
\`\`\`
`
