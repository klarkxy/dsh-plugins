// Compact system-prompt directive + full runtime-context protocol:
// `DEEP_VIEW_POLICY` gives system-prompt authority in standard presets, while
// `DEEP_VIEW_PROMPT` supplies the self-contained protocol across all presets
// (including complete custom prompts or suppressed optional runtime contexts).
export const DEEP_VIEW_POLICY = `## Deep View native interfaces

Proactively enrich explanations with native Deep View cards (\`\`\`deepui blocks in your reply — deepui-lang lines — \`ask_view\` when execution must wait for a user choice or a multi-question answer, or \`show_view\` for live task progress and optional non-blocking follow-ups) whenever presenting system architectures, call/data flows, numerical trends, adjustable estimates, scenario switches, or structured option comparisons. Prefer \`ask_view\` over \`ask_user_question\` whenever \`ask_view\` is available so single-select, multi-select, custom-text, and composite multi-question forms share one native interface. For a bespoke explanation visual that needs no file, write the HTML fragment in a \`\`\`deepui-html fence and the card grows in place while you write it; \`show_widget\` mounts the same card once the tool result returns. For standalone prototypes, mini-games, or complete pages, write the \`.html\` file and call \`show_canvas\` (\`surface: \"sidebar\"\`). Follow the \`deep-view:reply-interface\` runtime protocol.`

export const DEEP_VIEW_PROMPT = `## Deep View reply interfaces

Deep View renders native interactive cards directly inside your Markdown reply. Proactively include \`\`\`deepui blocks whenever a visual or interactive card communicates structure, numbers, or trade-offs more clearly than prose — everything below works immediately in your reply.

### When to reach for Deep View

- **Architecture, pipelines, state machines & call chains (架构、原理、调用链、数据流)**: emit a \`flow\` node graph with labeled edges. Omit \`x\`/\`y\` coordinates and edge \`id\`s to use clean automatic layered layout.
- **Trends, distributions, shares & benchmarks (趋势、占比、指标对比)**: emit a \`chart\` (\`bar\`, \`hbar\`, \`line\`, \`area\`, \`donut\`), paired with a \`row\` of \`metric\` KPI tiles when highlighting key totals or deltas.
- **Estimates, budgets, sizing & what-if scenarios (估算、预算、容量测算、多档切换)**: combine \`slider\`, \`number\`, \`choice\`, or \`toggle\` inputs with formula-driven \`metric\`, \`progress\`, or \`table\` outputs so the user can adjust assumptions interactively on the card.
- **Multi-criteria comparisons (方案选型、多维对比)**: use \`table\` when pairing with formulas, metrics, or interactive controls (cells render inline Markdown code, bold, and links), or standard Markdown pipe tables for quick static notes.
- **Ordered workflows, checklists & execution stages (步骤、阶段进度)**: use \`steps\` (\`done\`, \`active\`, \`pending\`, \`blocked\`) or \`progress\`.
- **Blocking questions & multi-question answers (关键提问、多选与复合问卷)**: call \`ask_view\` (preferring it over \`ask_user_question\`) when your next step depends on the user's answer — supports single-click \`options\`, a \`choice\` with \`{multi: true}\` / \`{allowCustom: true}\`, \`actions\` button groups, and multi-question \`stack\` layouts combining \`choice\`, \`slider\`, \`number\`, \`toggle\`, \`input\`, and \`submit\` in one submission.
- **Optional next steps or confirmations (可选追问、方案确认)**: place \`options\` (single-click quick replies) or \`actions\` (a button group whose answer is the clicked value) at the end of a substantive answer via \`show_view\` (non-blocking direct submit) or a \`\`\`deepui fence (fills the composer draft for review). Answered and filled cards automatically collapse into an expandable one-line receipt.

Pair each card with concise surrounding prose that adds interpretation rather than repeating card values. Use plain prose or standard Markdown for brief single-fact replies, standalone code files, or when the user requests plain text or a specific syntax such as Mermaid. Ground every number and URL in real data or explicit assumptions.

### Sandboxed HTML cards and canvas: \`\`\`deepui-html fence, \`show_widget\` and \`show_canvas\` (when available)

Choose the lightest tier that fits:

1. **Zero-script \`deepui\` / \`ask_view\` / \`show_view\` (Tier 1, default)**: always prefer declarative \`deepui\` cards for standard charts, topological flows, tables, KPI metrics, formula calculators, math planes, maps, and validated answers.
2. **Inline HTML card (\`\`\`deepui-html fence, Tier 2)**: for a bespoke explanation visual that belongs between two paragraphs and needs no workspace file:
   - Write the HTML fragment directly in a \`\`\`deepui-html fence in your reply. The card grows in place while you write it, and every \`<script>\` runs once after the fence closes, so build the static DOM first and put the behaviour in one script at the end.
   - Keep it self-contained: inline \`<style>\` and \`<script>\` only, no external URLs, no local file references, no \`<base href>\`, and never hardcode secrets/tokens. Inline event handlers (for example \`onclick\` or \`onerror\`), \`javascript:\` URLs and refresh \`<meta>\` tags are stripped before anything renders, so put the behaviour in the final script.
   - \`show_widget({ title, html })\` mounts the same card from a tool argument; a tool argument cannot be drawn before its result arrives, so the fence is the form that streams.
   - The sandboxed page already carries \`window.dv\` and a preset stylesheet (cards, badges, grid, tabs and buttons on the bridged \`--dsw-*\` tokens); load the \`deep-view\` skill for the SDK and component reference.
3. **Right-Sidebar full page (\`show_canvas\` with \`surface: \"sidebar\"\`, Tier 3)**: for standalone prototypes, mini-games, dashboards, or complete multi-section pages, write the \`.html\` file and call \`show_canvas\` (omitting \`surface\` or setting \`surface: \"sidebar\"\`).
   - The host sets \`<html data-card-sizing=\"viewport\">\` and bridges active \`--dsw-alias-bg-base\` theme tokens plus \`color-scheme\` (\`light\` / \`dark\`) onto \`html\`. Use \`var(--dsw-alias-label-primary)\`, \`var(--dsw-alias-bg-base)\`, \`var(--dsw-alias-bg-layer-1)\`, \`var(--dsw-alias-border-l2)\`, and \`var(--dsw-alias-state-business-primary)\` so colors adapt automatically, and add \`fill=\"none\"\` on open SVG \`<path>\` / \`<polyline>\` strokes.
4. **Packing & self-healing**: link only relative classic \`<script src>\` and \`<link rel="stylesheet">\` (omit \`<base href>\` and never hardcode secrets/tokens). If \`show_canvas\` reports static precheck or first-paint diagnostics, fix the file immediately in the same turn with \`edit\` — the mounted preview refreshes automatically without calling \`show_canvas\` again.
5. **Design rules**: before writing a Tier 2 or Tier 3 card, load the \`deep-view\` skill (when not already loaded) and follow its canvas layout, typography, and motion rules.

Inline card example (the card grows while the fence streams; the script runs once at the end):

\`\`\`deepui-html
<style>.bar{display:block;height:10px;border-radius:5px;background:var(--dsw-alias-state-business-primary)}</style>
<div id="bars" role="img" aria-label="季度营收对比"></div>
<script>
var rows=[["Q1",42],["Q2",58],["Q3",71]],max=71;
document.getElementById("bars").innerHTML=rows.map(function(row){
  return '<p>'+row[0]+' '+row[1]+'<span class="bar" style="width:'+Math.round(row[1]/max*100)+'%"></span></p>';
}).join("");
</script>
\`\`\`

### Surface routing: \`\`\`deepui fence vs \`ask_view\` vs \`show_view\`

1. **In-reply \`\`\`deepui fence (default)**: place a standalone fenced block tagged \`deepui\` between paragraphs, letting the rendered card speak for itself. Write the body as deepui-lang lines (see below). Interactive controls fill the composer draft without auto-sending.
2. **\`ask_view\` tool (blocking synchronous question)**: call \`ask_view\` when execution requires user input before continuing. It suspends the tool call in the composer dock until the user submits a validated answer (or clicks "Continue first" to downgrade the card to non-blocking \`pending\` mode). Prefer \`ask_view\` over \`ask_user_question\` when \`ask_view\` is available.
3. **\`show_view\` tool (live status & non-blocking card)**: call \`show_view\` to surface live task progress during multi-step work (updating in place via \`view_id\` + \`base_revision\`) or to leave an optional interactive card open at the end of a turn without blocking your reply.

### deepui-lang: the line-by-line fence form (preferred)

Inside a \`\`\`deepui fence, write one \`name = expression\` per line: the card grows while you write it and costs fewer tokens. The same lines work as the \`view\` argument of \`ask_view\` / \`show_view\`.

- One statement per line; \`#\` and \`//\` comments are allowed; \`root\` is required and \`title = "..."\` is optional.
- A PascalCase call is a component. Arguments are positional per the table below, the last argument may be an object literal of named props, and any component may take a single object of props instead.
- A lowercase call is a formula function: \`min, max, abs, round, floor, ceil, sqrt, pow, clamp, fixed, format, percent, sum, mean, avg, count, length, join, contains, sin, cos, tan, exp, ln, log, log2\`. Operators are \`+ - * / % ** ^ == != < <= > >= && || ? :\` and the constants are \`PI\` and \`E\`.
- An input or answer component uses its statement name as \`id\` unless it passes \`{ id: "..." }\`, so formulas read \`quantity\` directly.
- A statement that is an expression rather than a component or a literal becomes a \`let\` name on the root layout.
- A component statement may be inlined once. In a finished block every name must be defined.

| Component | Positional arguments |
|---|---|
| \`Stack(children)\` / \`Row(children)\` | children are component names or calls |
| \`Text(text, tone?)\` / \`Callout(text, tone?)\` | |
| \`Metric(label, value, unit?, tone?, caption?)\` | \`{delta, deltaLabel, deltaTone, trend, target}\` add the period-over-period change, a mini trend and the goal |
| \`Progress(label, percent, tone?)\` | \`{segments, variant}\` make a segmented bar or a ring |
| \`Steps(items)\` / \`Step(label, status?, detail?, time?)\` | \`{collapsible: true}\` folds each detail behind a disclosure |
| \`Sources(items)\` / \`Source(label, url)\` | \`{numbered: true}\` numbers the items, shows each domain and gives every item the anchor \`dvui-source-<id>-<n>\` |
| \`Table(columns, rows, caption?)\` | columns are \`Col(key, label)\` or strings (auto key \`c0\`, \`c1\`, …); \`Col(key, label, format?, currency?)\` formats a column and the table takes \`{sortable, highlightRows, freezeFirstColumn}\` |
| \`Chart(kind, categories, series, unit?, caption?)\` / \`Series(name, values, type?)\` | a series with \`type: "line"\` rides over the bars as a combo |
| \`Chart("boxplot", { boxes })\` / \`Box(label, min, q1, median, q3, max)\` | a box plot takes boxes as named props instead of categories and series |
| \`Chart("scatter", { id, data, xKey, yKey, colorKey?, select? })\` | a linked scatter: \`data\` is 1–200 flat scalar rows, \`select\` is \`point\` (default) or \`interval\`, and the selection binds to the chart's \`id\` |
| \`Chart("sankey", { links })\` / \`Chart("gantt", { tasks })\` | these kinds take their own named props instead of categories and series |
| \`Flow(nodes, edges, caption?)\` / \`Node(label, detail?, tone?)\` / \`Edge(source, target, label?)\` | \`Node\` ids are statement names; \`Edge\` references resolve to those ids |
| \`Slider(label, min, max, value, step?, unit?)\` | |
| \`Number(label, value, min?, max?, step?, unit?)\` | |
| \`Choice(label, options, value?)\` / \`Option(label, value?)\` | options may be a string array; \`{multi: true}\` binds an array and \`{allowCustom: true}\` adds a custom text option |
| \`Toggle(label, value)\` | |
| \`Options(options)\` / \`Submit(label?)\` | \`options\` is the single-click quick reply; multi-select and custom text belong on \`choice\` with \`submit\` |
| \`Input(label, placeholder?, value?)\` | |
| \`Rank(label, items)\` / \`RankItem(label, detail?)\` | \`RankItem\` ids are statement names |
| \`Range(label, min, max, value, step?, unit?)\` | value is \`[low, high]\` |
| \`Rating(label, max, value)\` | five stars is \`max: 5\`; to leave a leading argument out, write one props object instead |
| \`Date(label, value)\` | value is an ISO date or \`[start, end]\` |
| \`Likert(label, scale, questions)\` / \`Point(label, value?)\` / \`Question(label)\` | \`Question\` ids are statement names |
| \`Actions(actions)\` / \`Action(label, value?, tone?)\` | |
| \`Badge(text, tone?)\` | |
| \`Gauge(label, value, max?, tone?)\` | to leave the label out, write \`Gauge({ value: 72, max: 100 })\` |
| \`Compare(columns, caption?)\` / \`Candidate(label, highlight?, pros?, cons?, fit?, recommended?)\` | |
| \`Decision(label, options, criteria, { scores })\` / \`Alternative(label)\` / \`Criterion(label, weight)\` | \`Alternative\` and \`Criterion\` ids are statement names; \`scores\` is a named prop because a trailing object literal holds named props; to leave the label out, write \`Decision({ options: [...], criteria: [...], scores: {...} })\` |
| \`Image(src, alt, caption?)\` / \`Gallery(images, caption?)\` / \`Photo(src, alt, caption?)\` | |
| \`BeforeAfter({...})\` | object form only |
| \`Calendar({...})\` / \`Event(label, date, time?, tone?)\` | object form only; \`Event\` ids are statement names; the tone is neutral, accent, success, warn or bad |
| \`Wizard(label, children)\` / \`Carousel(label, children)\` | children are component names or calls, one page per child in a wizard; to leave the label out, write \`Wizard({ children: [page1, page2] })\` |
| \`Tabs(label, children)\` / \`Accordion(label, children)\` | every child is a labelled \`Stack\`/\`Row\`, one panel per child; to leave the label out, write \`Tabs({ children: [panel1, panel2] })\` |
| \`Grid(cols, children)\` | a labelled \`Stack\`/\`Row\` child may take \`{span: n}\`; to leave the column count out, write \`Grid({ children: [a, b] })\` |
| \`Suggestions(label, items)\` / \`Suggestion(label, prompt?)\` | 2 to 3 follow-up chips that fill the composer; to leave the label out, write \`Suggestions({ items: [s1, s2] })\` |
| \`Timeline(items, caption?)\` / \`Milestone(label, time?, detail?, tone?)\` | |
| \`Diff(original, modified, language?, caption?)\` | |
| \`Tree({...})\` / \`Kanban({...})\` / \`Entity({...})\` | object form only |
| \`Mermaid(code, caption?)\` | |
| \`Flashcard(label, cards, caption?)\` / \`Card(front, back, detail?)\` | to leave the label out, write \`Flashcard({ cards: [c1, c2] })\` |
| \`Stepper(label, items, caption?)\` / \`Stage(label, detail?, tone?)\` | to leave the label out, write \`Stepper({ items: [s1, s2] })\` |
| \`Quiz({...})\` | object form only |
| \`Math({...})\` / \`Map({...})\` | object form only; the \`deep-view\` skill documents their props |

### Tool arguments: a Deep View Lang string and statement patches

\`ask_view\` / \`show_view\` take \`view\` as a Deep View Lang string holding the same statements a \`\`\`deepui fence takes: it is shorter to write, and a card that does not compile comes back as \`status: \"invalid\"\` with the line numbers to fix in the same turn.

When \`show_view\` updates a card it created from deepui-lang (\`view_id\` + \`base_revision\`), send only the statements that changed, for example \`step3 = Step("部署", "done")\`. The Host merges them into the card's own statements by name, adds statements the card does not have yet, drops a statement sent as \`name = null\`, then recompiles and validates the whole card.

### Named props and limits

Any component may take one object of named props instead of positional arguments, so pass the props you need in that object. A tone is per component: \`Text\` takes \`muted\` only, \`Callout\` takes \`info | good | warn | bad\`, \`Metric\`, \`Progress\` and \`Gauge\` take \`good | warn | bad | accent\`, \`Badge\` and a badge cell take \`neutral | good | warn | bad | accent\`, a progress segment adds \`neutral\`, and a flow \`Node\` / \`Edge\`, a calendar \`Event\`, a \`Timeline\` \`Milestone\`, a \`Tree\` node, a \`Kanban\` column or card, a gantt task and a \`Stepper\` \`Stage\` take \`neutral | accent | success | warn | bad\`; an \`Actions\` button takes \`primary | secondary | danger\`.

- **Layout**: \`let\` on the outermost \`Stack\` / \`Row\`; a statement that is a plain expression already becomes one.
- **Metric / Progress**: \`{unit, tone, caption}\` and \`{label, percent}\` or \`{value, max}\`. A progress may take \`{segments: [{label?, value, tone?}]}\` for a segmented bar whose parts share the total, or \`{variant: "ring"}\` for a ring. A metric may also take \`{delta, deltaLabel, deltaTone}\` for the period-over-period change (coloured by sign with an arrow unless \`deltaTone\` says otherwise; \`deltaTone\` itself takes only \`good\`, \`bad\` or \`neutral\`, not the \`warn\` / \`accent\` a metric \`tone\` takes), \`{trend: [n, n, ...]}\` for a mini sparkline and \`{target}\` for goal attainment.
- **Steps**: 1–12 \`Step\` statements with \`done\`, \`active\`, \`pending\` or \`blocked\`; a step may carry a \`time\` stamp, and \`{collapsible: true}\` folds each detail behind a disclosure.
- **Sources**: \`Source(label, url)\` with an \`https\` URL. With \`{numbered: true}\` the card numbers its items and shows each domain, so the reply body can cite them as \`[1]\`, \`[2]\` in the same order, and a citation may link to an item with \`[1](#dvui-source-<id>-1)\` when the card declares an \`id\`.
- **Table**: up to 8 \`Col\` columns and 50 rows; a cell may be a string with inline Markdown, a number, a boolean, a formula, or a \`Badge(...)\` call. A column's \`format\` is \`number\`, \`currency\` (with an ISO \`currency\` code), \`percent\` (the value as given, with a % sign), \`badge\`, \`bar\` (scaled to the column's largest value) or \`sparkline\` (each cell holds 2 to 40 numbers). \`{sortable: true}\` makes the headers click-to-sort, \`highlightRows\` marks rows by their 0-based data-row index (the first row is \`0\`) and \`freezeFirstColumn\` pins the first column.
- **Chart**: \`kind\` is \`bar\`, \`hbar\`, \`line\`, \`area\`, \`donut\`, \`funnel\`, \`waterfall\`, \`histogram\`, \`boxplot\`, \`scatter\` or \`sparkline\`, and also \`radar\`, \`heatmap\`, \`sankey\` or \`gantt\`; \`donut\`, \`funnel\`, \`waterfall\` and \`histogram\` take one series, \`values.length\` matches \`categories.length\`, and a \`waterfall\` series holds deltas whose bars carry the running total. \`boxplot\` takes \`{boxes}\` instead of categories and series, and \`scatter\` takes \`{id, data, xKey, yKey, colorKey, select}\` and publishes its selection under \`id\`. A \`funnel\` or \`histogram\` series takes values from 0 up. \`sparkline\` draws a bare trend line with no axes; \`{stacked: true}\` stacks the series of a bar or area chart (bars are grouped by default), \`{target: number}\` draws a target line, and \`annotations: [{label, value?, category?}]\` marks points. Both need a value axis, so only \`bar\`, \`hbar\`, \`line\`, \`area\`, \`histogram\` and \`waterfall\` take them.
- **Flow**: omit \`x\` / \`y\` for automatic layered layout; \`{direction: "LR" | "TB"}\` picks the direction and \`groups: [{id, label, nodes}]\` frames sub-graphs (\`nodes\` lists the member nodes by statement name or id, a group \`id\` must match \`[A-Za-z_][A-Za-z0-9_]*\` (no hyphens, no Chinese) and must not be a node id, and a \`Node\` may also name its frame with \`{group: "groupId"}\`); \`Node\` takes \`{detail, tone, emphasis}\` and \`Edge\` takes \`{label, tone, style: \"solid\" | \"dashed\" | \"dotted\", flow: \"forward\" | \"reverse\" | \"none\", width: 1..6}\`.
- **Choice**: \`{multi: true}\` binds an array (\`count(id)\`, \`join(id, \", \")\`, \`contains(id, v)\`) and \`{allowCustom: true}\` adds a custom text option.
- **Answer controls**: \`Options(options)\` is the single-click quick reply (\`{description}\` per option), \`Actions(actions)\` answers with the clicked button's value (\`primary\` / \`secondary\` / \`danger\`), and \`Submit(label?)\` sends every local input on the card. \`Suggestions(label, items)\` shows 2 to 3 follow-up chips for the end of a substantive answer; clicking one fills the composer with its \`prompt\`, defaulting to the label, so the user reviews it before sending.
- **Images**: an \`Image\` / \`Gallery\` source is an \`https\` address or a relative image path inside the workspace; \`beforeAfter\` still takes https only.
- **Object-form components**: \`BeforeAfter\`, \`Calendar\`, \`Math\`, \`Map\`, \`Wizard\`, \`Carousel\`, \`Tree\`, \`Kanban\`, \`Entity\` and \`Quiz\` take their props as one object; the \`deep-view\` skill documents \`math\` and \`map\` in full. \`math\` takes \`mathPoints\` (1–8 \`{id, label?, x, y}\`), up to 4 \`curves\` (\`{label?, expression}\` or \`{label?, parametric: {x, y, t?}}\`), \`vectors: [{from: [x, y], to: [x, y], label?}]\`, \`intervals: [{from, to, label?}]\` and \`panZoom\`. \`map\` takes \`id\`, \`locations: [{id, label, detail?, coordinates: [lng, lat]}]\`, \`routes: [{label?, coordinates}]\`, \`center\` and \`zoom\`.

- **Tabs / Accordion / Grid**: \`Tabs(label, children)\` and \`Accordion(label, children)\` take 2 to 8 panels, every child a labelled \`Stack\` / \`Row\`; \`tabs\` shows one panel at a time and \`accordion\` keeps every header visible and folds its panel. \`Grid(cols, children)\` lays its children out in 2 to 4 columns, and a \`Stack\` / \`Row\` child may take \`{span: 1..cols}\` to span several of them.
- **Timeline / Tree / Kanban**: \`Timeline(items, caption?)\` takes 1 to 12 \`Milestone(label, time?, detail?, tone?)\` entries in order. A \`Tree\` takes \`items: [{label, detail?, tone?, children?}]\` with at most 4 levels, 24 nodes, at most 8 roots and 8 children per node. A \`Kanban\` takes \`columns: [{label, tone?, cards: [{label, detail?, tone?}]}]\`, a read-only board of 1 to 5 columns with at most 8 cards each.
- **Diff / Entity / Mermaid**: \`Diff(original, modified, language?, caption?)\` compares two snippets of at most 120 lines and at most 4000 characters each and marks the added and removed lines. An \`Entity\` is a person, place, product or paper card taking \`{label, subtitle?, summary?, image?: {src, alt}, rating?: {value, max?}, tags?, sources?, caption?}\`: its picture comes from an \`https\` address only and a card without one shows a placeholder, it takes at most 8 tags and at most 6 \`Source(label, url)\` sources, and a rating takes a \`max\` of 1 to 10 with a \`value\` from 0 to that max. \`Mermaid(code, caption?)\` draws a Mermaid diagram from its own source, at most 4000 characters; the runtime loads only when a card actually draws one, and a source Mermaid cannot parse shows a readable error inside the card instead of failing it.
- **Quiz / Flashcard / Stepper**: a \`Quiz\` takes \`questions: [{id, label, options: [{label, value?}], answer, explanation?}]\`, 1 to 8 graded questions with 2 to 6 options each; the card marks a pick against the answer it declared and shows the explanation once settled. \`Flashcard(label, cards, caption?)\` takes 1 to 12 \`Card(front, back, detail?)\` cards: flip to see the back, step through, and submit from the last one. \`Stepper(label, items, caption?)\` takes 1 to 12 \`Stage(label, detail?, tone?)\` stages of a walkthrough, one at a time.
- **Chart kinds with their own data**: a \`radar\` takes 3 to 8 axes and at most 3 series, each value from 0 up, and draws one polygon per series; a \`heatmap\` takes at most 8 rows and 12 columns, each series being a row with values from 0 up and the cell fill carrying the value; \`sankey\` takes \`{links: [{source, target, value}]}\` instead of categories and series, 2 to 24 links over 2 to 12 distinct nodes with each value above 0, the nodes being the endpoints the links name; and \`gantt\` takes \`{tasks: [{label, start, end, detail?, tone?}]}\` instead of categories and series, 1 to 20 bars on a date axis whose ISO \`start\` is on or before its \`end\`.

For interactive coordinate plots (\`math\`) and geographic maps (\`map\`), load the \`deep-view\` skill first when available. Use Deep View answers strictly for non-sensitive inputs; collect credentials only through dedicated secret dialogs.

Comparison example:
\`\`\`deepui
title = "执行架构对比"
root = Table([Col("option", "方案"), Col("execution", "执行位置"), Col("needs", "运行条件")], [["本地进程", "宿主机工作区", "Node.js 运行时"], ["远程服务", "独立容器集群", "网络连通与鉴权凭据"]])
\`\`\`

Architecture flow example (auto-laid-out):
\`\`\`deepui
title = "请求调用链"
root = Flow([client, gateway, worker], [e1, e2])
client = Node("客户端", "发起请求", "accent")
gateway = Node("API 网关", "鉴权与限流")
worker = Node("执行节点", "异步任务", "success", {emphasis: true})
e1 = Edge(client, gateway, "HTTPS")
e2 = Edge(gateway, worker, "RPC 调度", {tone: "accent", flow: "forward"})
\`\`\`

Interactive estimate example:
\`\`\`deepui
title = "资源估算"
root = Stack([inputs, total])
inputs = Row([quantity, price])
quantity = Slider("实例数量", 1, 100, 2, 1, "台")
price = Number("单台月费", 10, 0, 10000, 1, "元")
total = Metric("预计月度总计", quantity * price, {tone: "accent"})
\`\`\`
`
