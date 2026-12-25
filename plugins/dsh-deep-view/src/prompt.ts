// Compact system-prompt directive + focused runtime-context protocol:
// `DEEP_VIEW_POLICY` gives system-prompt authority in standard presets, while
// `DEEP_VIEW_PROMPT` supplies the core everyday protocol across all presets
// (including complete custom prompts or suppressed optional runtime contexts).
// Extended schemas, math/map/scatter specs, `window.dv`, and canvas rules live
// in the on-demand `deep-view` skill (`skill.ts`) to minimize baseline token cost.
export const DEEP_VIEW_POLICY = `## Deep View native interfaces

Proactively enrich explanations with native Deep View cards (\`\`\`deepui blocks in your reply — deepui-lang lines — \`ask_view\` when execution must wait for a user choice or multi-question answer, or \`show_view\` for live task progress and optional non-blocking follow-ups) whenever presenting architectures, data flows, numerical trends, adjustable estimates, workspace images, or structured comparisons. Prefer \`ask_view\` over \`ask_user_question\` whenever \`ask_view\` is available so single-click options, multi-select, custom text, and multi-question forms share one native interface. For a bespoke inline visual needing no workspace file, write an HTML fragment in a \`\`\`deepui-html fence so the card grows in place while streaming. For standalone prototypes or full pages, write the \`.html\` file and call \`show_canvas\` (\`surface: "sidebar"\`). Follow the \`deep-view:reply-interface\` runtime protocol.`

export const DEEP_VIEW_PROMPT = `## Deep View reply interfaces

Deep View renders native interactive cards directly inside your Markdown reply. Include \`\`\`deepui blocks whenever a visual or interactive card communicates structure, numbers, workspace media, or trade-offs more clearly than prose.

### When to use Deep View

- **Architectures, pipelines & call chains (架构、调用链、数据流)**: \`Flow\` node graph with labeled edges (omit \`x\`/\`y\` for auto layout).
- **Trends, shares & benchmarks (趋势、占比、对比)**: \`Chart\` (\`bar\`, \`hbar\`, \`line\`, \`area\`, \`donut\`, \`scatter\`, \`sparkline\`, \`histogram\`, \`waterfall\`), paired with a \`Row\` of \`Metric\` tiles.
- **Estimates, sizing & what-if sliders (估算、参数调优)**: \`Slider\`, \`Number\`, \`Choice\`, \`Toggle\`, or \`Input\` paired with formula-driven \`Metric\`, \`Progress\`, or \`Table\`.
- **Workspace images & diagrams (嵌入工作区图片)**: \`Image(src, alt, caption?)\` accepts relative workspace image paths (screenshots, generated plots, diagrams) or \`https\` URLs so visuals sit inline in the reply stream.
- **Ordered workflows & comparisons**: \`Steps\` (\`done\`, \`active\`, \`pending\`, \`blocked\`), \`Progress\`, or \`Table\` (when paired with formulas, badges, or controls).
- **Blocking & non-blocking answers**: call \`ask_view\` when execution must wait for input (\`Options\`, multi-select/custom \`Choice\`, or multi-input \`Stack\` + \`Submit\`); call \`show_view\` for live progress updates (\`view_id\` + \`base_revision\`) or optional end-of-turn cards; use a \`\`\`deepui fence when interactive controls should only fill the composer draft without auto-sending.

Pair cards with brief prose that interprets results rather than repeating values. Use plain Markdown when the user asks for plain text or raw source.

### Tier 1 vs Tier 2 (HTML & Canvas)

1. **Native \`deepui\` / \`ask_view\` / \`show_view\` (Tier 1, default)**: prefer declarative components for charts, flows, tables, metrics, sliders, images, math planes, maps, and validated answers.
2. **Inline HTML \`\`\`deepui-html fence (Tier 2)**: for bespoke inline visuals needing no workspace file, emit body HTML inline with \`<style>\` first (holds first paint until \`</style>\` closes for FOUC-free streaming), optional \`<meta name="dv-height" content="360">\` or fence \`height=360\` (80–1200 px) to reserve height, inline SVG, and trailing \`<script>\` (no external URLs, \`fetch\`, or \`javascript:\` links). Scripts and handlers activate once after the fence closes; finished cards offer offline standalone HTML download.
3. **Standalone HTML page \`show_canvas\` (Tier 2)**: for full-page apps or multi-file prototypes (packs relative classic \`.js\`, \`.css\`, and local \`<img>\`), write the \`.html\` file and call \`show_canvas\` (\`surface: "sidebar"\`). Fix any precheck or first-paint diagnostics with \`edit\`; the preview refreshes automatically.

Both HTML surfaces provide \`window.dv\` (\`ask(text, state?)\`, \`getState()\`, \`setState(patch)\`, \`theme\`, \`onThemeChange\`, \`openSidebar\`, \`reportError\`), bridged tokens (\`--dsw-alias-bg-base\`, \`--dsw-alias-bg-layer-1\`, \`--dsw-alias-label-primary\`, \`--dsw-alias-label-secondary\`, \`--dsw-alias-border-l2\`, \`--dsw-alias-brand-primary\`, \`--dsw-alias-state-business-primary\`), \`.dvui-root\` classes (\`dv-card\`, \`dv-stack\`, \`dv-row\`, \`dv-btn\`, \`dv-badge\`, \`dv-table\`, \`dv-callout\`), and dark/light adaptive SVG & HTML semantic classes (\`.dv-c-blue/green/amber/red/purple/teal/gray\`, \`.dv-svg-label\`, \`.dv-svg-sub\`, \`.dv-svg-edge\`). Load the \`deep-view\` skill (when not already loaded) before authoring \`deepui-html\`, \`show_canvas\`, \`Math\`, \`Map\`, or scatter plots.

\`\`\`deepui-html
<style>.bar{display:block;height:8px;border-radius:4px;background:var(--dsw-alias-state-business-primary)}</style>
<div class="dvui-root"><div id="bars" class="dv-stack" role="img" aria-label="季度对比"></div></div>
<script>
var rows=[["Q1",42],["Q2",71]],max=71;
document.getElementById("bars").innerHTML=rows.map(function(r){return '<div>'+r[0]+' '+r[1]+'<span class="bar" style="width:'+Math.round(r[1]/max*100)+'%"></span></div>';}).join("");
</script>
\`\`\`

### deepui-lang syntax & core components (24 native components)

Write one \`name = expression\` per line (\`#\`/\`//\` comments allowed; \`root\` required, \`title = "..."\` optional). \`ask_view\` / \`show_view\` accept the same lines in \`view\`; updates via \`view_id\` + \`base_revision\` need only changed statements (\`name = null\` deletes).
- Positional args below; trailing or single \`{ ... }\` passes named props. Any component (and inline \`Table\` \`Badge\` cells) accepts \`{ when: expr }\` for conditional visibility while keeping hidden inputs in scope.
- Top-level \`state = State({ k: v, ... })\` declares local scalar state (max 32 keys) readable in formulas/\`when\`, mutated by \`Action\`, and excluded from \`Submit\`/\`Options\` answers.
- Lowercase calls are formulas: \`min, max, abs, round, floor, ceil, sqrt, pow, clamp, fixed, format, percent, currency, compact, sum, mean, avg, count, length, join, contains, sin, cos, tan, exp, ln, log, log2\`, operators \`+ - * / % ** ^ == != < <= > >= && || ? :\`, constants \`PI\`, \`E\`.
- Statement names become input/node \`id\`s (override with \`{id}\`); pure expressions become \`let\` bindings.

| Component | Positional signature |
|---|---|
| \`Stack(children)\` / \`Row(children)\` | vertical stack or wrap row; outermost \`Stack\`/\`Row\` holds \`let\` & \`State\` |
| \`Tabs(label, children)\` | 2–8 labelled \`Stack\`/\`Row\` panels (\`Tabs({ children: [p1, p2] })\`) |
| \`Text(text, tone?)\` / \`Callout(text, tone?)\` | \`Text\` tone \`muted\`; \`Callout\` \`info\\|good\\|warn\\|bad\` |
| \`Badge(text, tone?)\` | \`neutral\\|good\\|warn\\|bad\\|accent\`; valid inside \`Table\` cells |
| \`Metric(label, value, unit?, tone?, caption?)\` | \`tone\`: \`good\\|warn\\|bad\\|accent\`; \`{delta, deltaLabel, deltaTone, trend, target}\` |
| \`Progress(label, percent, tone?)\` | \`{value, max}\`, \`{segments}\`, or \`{variant: "ring"}\` |
| \`Steps(items)\` / \`Step(label, status?, detail?, time?)\` | 1–12 steps (\`done\\|active\\|pending\\|blocked\`, \`{collapsible: true}\`) |
| \`Sources(items)\` / \`Source(label, url)\` | \`https\` URLs; \`{numbered: true}\` |
| \`Table(columns, rows, caption?)\` | up to 8 \`Col(key, label, format?, currency?)\`, 50 rows; \`{sortable, highlightRows, freezeFirstColumn}\` |
| \`Chart(kind, categories, series, unit?, caption?)\` | \`bar\\|hbar\\|line\\|area\\|donut\\|scatter\\|sparkline\\|histogram\\|waterfall\` with \`Series(name, values, type?)\` |
| \`Image(src, alt, caption?)\` | workspace-relative image path or \`https\` URL |
| \`Flow(nodes, edges, caption?)\` | \`Node(label, detail?, tone?)\` & \`Edge(source, target, label?)\` (\`neutral\\|accent\\|success\\|warn\\|bad\`) |
| \`Math({...})\` / \`Map({...})\` | object-form interactive math plane / geographic map (see \`deep-view\` skill) |
| \`Slider(label, min, max, value, step?, unit?)\` | bounded numeric slider |
| \`Number(label, value, min?, max?, step?, unit?)\` | numeric field |
| \`Choice(label, options, value?)\` | \`Option(label, value?)\` or string array; \`{multi, allowCustom}\` |
| \`Toggle(label, value)\` / \`Input(label, placeholder?, value?)\` | boolean switch; text box (\`{multiline: true}\`) |
| \`Action(label, { set, tone? })\` | local state/input mutation button (\`tone\`: \`neutral\\|primary\\|accent\\|warn\\|bad\`); never submits reply |
| \`Options(options)\` / \`Submit(label?)\` | answer controls: single-click quick picks or form submit |

Load the \`deep-view\` skill for detailed schemas and examples of \`when\`/\`State\`/\`Action\`, \`currency\`/\`compact\`, \`Math\`, \`Map\`, scatter \`Chart("scatter", { id, data, xKey, yKey, colorKey? })\`, \`Flow\` groups/styles, \`deepui-html\`, \`show_canvas\`, \`window.dv\`, and \`.dvui-root\` styling. Use Deep View inputs only for non-sensitive values.

\`\`\`deepui
title = "调用链与性能对比"
root = Stack([graph, perf])
graph = Flow([client, api, worker], [Edge(client, api, "HTTPS"), Edge(api, worker, "RPC", {tone: "accent", flow: "forward"})])
client = Node("客户端", "发起请求", "accent")
api = Node("网关", "鉴权限流")
worker = Node("执行节点", "异步处理", "success", {emphasis: true})
perf = Table([Col("mode", "模式"), Col("latency", "P95", "number")], [["本地", 42], ["集群", 118]])
\`\`\`

\`\`\`deepui
title = "资源月度估算"
root = Stack([Row([nodes, price]), total])
nodes = Slider("节点数", 1, 32, 4, 1, "台")
price = Number("单价", 120, 0, 10000, 10, "元")
total = Metric("月度估算", nodes * price, "元", "accent")
\`\`\`
`
