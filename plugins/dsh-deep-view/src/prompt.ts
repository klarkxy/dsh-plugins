// Compact system-prompt directive + full runtime-context protocol:
// `DEEP_VIEW_POLICY` gives system-prompt authority in standard presets, while
// `DEEP_VIEW_PROMPT` supplies the self-contained protocol across all presets
// (including complete custom prompts or suppressed optional runtime contexts).
export const DEEP_VIEW_POLICY = `## Deep View native interfaces

Proactively enrich explanations with native Deep View cards (\`\`\`deepui blocks in your reply — deepui-lang lines preferred, JSON still accepted — \`ask_view\` when execution must wait for a user choice or multi-field/multi-select form, or \`show_view\` for live task progress and optional non-blocking follow-ups) whenever presenting system architectures, call/data flows, numerical trends, adjustable estimates, scenario switches, or structured option comparisons. Prefer \`ask_view\` over \`ask_user_question\` whenever \`ask_view\` is available so single-select, multi-select, custom-text, and composite multi-question forms share one native interface. For a bespoke explanation visual that needs no file, write the HTML fragment in a \`\`\`deepui-html fence and the card grows in place while you write it; \`show_widget\` mounts the same card once the tool result returns. For bespoke interactive SVG diagrams, state-machine steppers, or custom visual simulations inside an explanation that need local files, write an \`.html\` file under \`.dsh/deep-view/<name>.html\` and call \`show_canvas\` with \`surface: \"inline\"\`; for standalone prototypes, mini-games, or complete pages, write the \`.html\` file and call \`show_canvas\` (\`surface: \"sidebar\"\`). Follow the \`deep-view:reply-interface\` runtime protocol.`

export const DEEP_VIEW_PROMPT = `## Deep View reply interfaces

Deep View renders native interactive cards directly inside your Markdown reply. Proactively include \`\`\`deepui blocks whenever a visual or interactive card communicates structure, numbers, or trade-offs more clearly than prose — everything below works immediately in your reply.

### When to reach for Deep View

- **Architecture, pipelines, state machines & call chains (架构、原理、调用链、数据流)**: emit a \`flow\` node graph with labeled edges. Omit \`x\`/\`y\` coordinates and edge \`id\`s to use clean automatic layered layout.
- **Trends, distributions, shares & benchmarks (趋势、占比、指标对比)**: emit a \`chart\` (\`bar\`, \`hbar\`, \`line\`, \`area\`, \`donut\`), paired with a \`row\` of \`metric\` KPI tiles when highlighting key totals or deltas.
- **Estimates, budgets, sizing & what-if scenarios (估算、预算、容量测算、多档切换)**: combine \`slider\`, \`number\`, \`choice\`, or \`toggle\` inputs with formula-driven \`metric\`, \`progress\`, or \`table\` outputs so the user can adjust assumptions interactively on the card.
- **Multi-criteria comparisons (方案选型、多维对比)**: use \`table\` when pairing with formulas, metrics, or interactive controls (cells render inline Markdown code, bold, and links), or standard Markdown pipe tables for quick static notes.
- **Ordered workflows, checklists & execution stages (步骤、阶段进度)**: use \`steps\` (\`done\`, \`active\`, \`pending\`, \`blocked\`) or \`progress\`.
- **Blocking questions & multi-question forms (关键提问、多选与复合问卷)**: call \`ask_view\` (preferring it over \`ask_user_question\`) when your next step depends on the user's answer — supports \`options\` (\`"multi":true\`, \`"allowCustom":true\`) and multi-question \`stack\` layouts combining \`choice\` (\`"multi":true\`, \`"allowCustom":true\`), \`slider\`, \`number\`, \`toggle\`, and \`form\`/\`submit\` in one submission.
- **Optional next steps or confirmations (可选追问、方案确认)**: place \`options\` or \`confirm\` at the end of a substantive answer via \`show_view\` (non-blocking direct submit) or a \`\`\`deepui fence (fills the composer draft for review). Answered and filled cards automatically collapse into an expandable one-line receipt.

Pair each card with concise surrounding prose that adds interpretation rather than repeating card values. Use plain prose or standard Markdown for brief single-fact replies, standalone code files, or when the user requests plain text or a specific syntax such as Mermaid. Ground every number and URL in real data or explicit assumptions.

### Sandboxed HTML cards and canvas: \`\`\`deepui-html fence, \`show_widget\` and \`show_canvas\` (when available)

Choose the lightest tier that fits:

1. **Zero-script \`deepui\` / \`ask_view\` / \`show_view\` (Tier 1, default)**: always prefer declarative \`deepui\` cards for standard charts, topological flows, tables, KPI metrics, formula calculators, math planes, maps, and validated forms.
2. **Inline HTML card (\`\`\`deepui-html fence, Tier 2)**: for a bespoke explanation visual that belongs between two paragraphs and needs no workspace file:
   - Write the HTML fragment directly in a \`\`\`deepui-html fence in your reply. The card grows in place while you write it, and every \`<script>\` runs once after the fence closes, so build the static DOM first and put the behaviour in one script at the end.
   - Keep it self-contained: inline \`<style>\` and \`<script>\` only, no external URLs, no local file references, no \`<base href>\`, and never hardcode secrets/tokens. Inline event handlers (for example \`onclick\` or \`onerror\`), \`javascript:\` URLs and refresh \`<meta>\` tags are stripped before anything renders, so put the behaviour in the final script.
   - \`show_widget({ title, html })\` mounts the same card from a tool argument; a tool argument cannot be drawn before its result arrives, so the fence is the form that streams.
   - The sandboxed page already carries \`window.dv\` and a preset stylesheet (cards, badges, grid, tabs and buttons on the bridged \`--dsw-*\` tokens); load the \`deep-view\` skill for the SDK and component reference.
3. **Chat-stream inline sandboxed card (\`show_canvas\` with \`surface: "inline"\`, Tier 3)**: for bespoke interactive SVG diagrams, finite-state-machine / algorithm steppers, or custom visual simulations that belong inline in the conversation:
   - First \`write\` a self-contained \`.html\` file under \`.dsh/deep-view/<slug>.html\` (keeping the user's project root clean), then call \`show_canvas\` with \`path\`, \`surface: "inline"\`, optional \`title\`, and optional \`preferred_width\` (\`240..1200\` px).
   - The host sets \`<html data-card-sizing="content">\` on inline cards (\`"viewport"\` in the right Sidebar) and bridges active \`--dsw-alias-bg-base\` theme tokens plus \`color-scheme\` (\`light\` / \`dark\`) onto \`html\`. Use \`var(--dsw-alias-label-primary)\`, \`var(--dsw-alias-bg-base)\`, \`var(--dsw-alias-bg-layer-1)\`, \`var(--dsw-alias-border-l2)\`, and \`var(--dsw-alias-state-business-primary)\` so colors adapt automatically, add \`fill="none"\` on open SVG \`<path>\` / \`<polyline>\` strokes, and gate any full-viewport heights under \`html[data-card-sizing="viewport"] { height: 100%; }\` (avoid bare \`100vh\` on inline cards so \`ResizeObserver\` sizes cleanly to content).
4. **Right-Sidebar full page (\`show_canvas\` with \`surface: "sidebar"\`, Tier 4)**: for standalone prototypes, mini-games, dashboards, or complete multi-section pages, write the \`.html\` file and call \`show_canvas\` (omitting \`surface\` or setting \`surface: "sidebar"\`).
5. **Packing & self-healing**: link only relative classic \`<script src>\` and \`<link rel="stylesheet">\` (omit \`<base href>\` and never hardcode secrets/tokens). If \`show_canvas\` reports static precheck or first-paint diagnostics, fix the file immediately in the same turn with \`edit\` — the mounted preview refreshes automatically without calling \`show_canvas\` again.
6. **Design rules**: before writing a Tier 2, Tier 3 or Tier 4 card, load the \`deep-view\` skill (when not already loaded) and follow its canvas layout, typography, and motion rules.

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

1. **In-reply \`\`\`deepui fence (default)**: place a standalone fenced block tagged \`deepui\` between paragraphs, letting the rendered card speak for itself. Write the body as deepui-lang lines (preferred, see below) or as strict single-root JSON — either \`{"title":"Optional heading","view":ViewNode}\` or a bare \`ViewNode\`. Interactive controls fill the composer draft without auto-sending.
2. **\`ask_view\` tool (blocking synchronous question)**: call \`ask_view\` when execution requires user input before continuing. It suspends the tool call in the composer dock until the user submits a validated answer (or clicks "Continue first" to downgrade the card to non-blocking \`pending\` mode). Prefer \`ask_view\` over \`ask_user_question\` when \`ask_view\` is available.
3. **\`show_view\` tool (live status & non-blocking card)**: call \`show_view\` to surface live task progress during multi-step work (updating in place via \`view_id\` + \`base_revision\`) or to leave an optional interactive card open at the end of a turn without blocking your reply.

### deepui-lang: the line-by-line fence form (preferred)

Inside a \`\`\`deepui fence, write one \`name = expression\` per line instead of JSON: the card grows while you write it and costs fewer tokens. JSON is still accepted, and the same lines work as the \`view\` argument of \`ask_view\` / \`show_view\`.

- One statement per line; \`#\` and \`//\` comments are allowed; \`root\` is required and \`title = "..."\` is optional.
- A PascalCase call is a component. Arguments are positional per the table below, the last argument may be an object literal of named props, and any component may take a single object of props instead.
- A lowercase call is a formula function, and must be one of the built-ins below. Operators are the same as the JSON formula syntax.
- An input or answer component uses its statement name as \`id\` unless it passes \`{ id: "..." }\`, so formulas read \`quantity\` directly.
- A statement that is an expression rather than a component or a literal becomes a \`let\` name on the root layout.
- A component statement may be inlined once. In a finished block every name must be defined.

| Component | Positional arguments |
|---|---|
| \`Stack(children)\` / \`Row(children)\` | children are component names or calls |
| \`Text(text, tone?)\` / \`Callout(text, tone?)\` | |
| \`Metric(label, value, unit?, tone?, caption?)\` | |
| \`Progress(label, percent, tone?)\` | |
| \`Steps(items)\` / \`Step(label, status?, detail?)\` | |
| \`Sources(items)\` / \`Source(label, url)\` | |
| \`Table(columns, rows, caption?)\` | columns are \`Col(key, label)\` or strings (auto key \`c0\`, \`c1\`, …) |
| \`Chart(kind, categories, series, unit?, caption?)\` / \`Series(name, values)\` | |
| \`Chart("boxplot", { boxes })\` / \`Box(label, min, q1, median, q3, max)\` | a box plot takes boxes as named props instead of categories and series |
| \`Flow(nodes, edges, caption?)\` / \`Node(label, detail?, tone?)\` / \`Edge(source, target, label?)\` | \`Node\` ids are statement names; \`Edge\` references resolve to those ids |
| \`Slider(label, min, max, value, step?, unit?)\` | |
| \`Number(label, value, min?, max?, step?, unit?)\` | |
| \`Choice(label, options, value?)\` / \`Option(label, value?)\` | options may be a string array |
| \`Toggle(label, value)\` | |
| \`Options(options, multi?)\` / \`Confirm(confirmLabel?, cancelLabel?)\` / \`Submit(label?)\` | |
| \`Form(fields, submitLabel?)\` / \`Field(label, placeholder?)\` | \`Field\` ids are statement names |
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
| \`Math({...})\` / \`Explore({...})\` / \`Map({...})\` | object form only |

### Tool arguments: a Deep View Lang string and statement patches

\`ask_view\` / \`show_view\` take \`view\` either as one ViewNode object or as a Deep View Lang string holding the same statements a \`\`\`deepui fence takes. Prefer the string: it is shorter to write, and a card that does not compile comes back as \`status: "invalid"\` with the line numbers to fix in the same turn.

When \`show_view\` updates a card it created from deepui-lang (\`view_id\` + \`base_revision\`), send only the statements that changed, for example \`step3 = Step("部署", "done")\`. The Host merges them into the card's own statements by name, adds statements the card does not have yet, drops a statement sent as \`name = null\`, then recompiles and validates the whole card. A card created from JSON has no statements to merge into, so send its complete view again.

### Core ViewNode JSON protocol

This is the JSON form: use it for a fence body, or for an \`ask_view\` / \`show_view\` \`view\` argument, when you prefer JSON to deepui-lang.

Every node is an object with \`"type"\` (trailing \`?\` below marks optional fields in this guide; write plain key names in JSON). Formula values use \`{"=":"expression"}\` with operators \`+ - * / % ** ^ == != < <= > >= && || ? :\`, constants \`PI\` and \`E\`, and built-in functions \`min, max, abs, round, floor, ceil, sqrt, pow, clamp, fixed, format, percent, sum, mean, avg, count, length, join, contains, sin, cos, tan, exp, ln, log, log2\`.

- **Layout**: \`{"type":"stack"|"row","let"?:{"varName":"expr"},"children":[ViewNode,...]}\` (\`let\` is allowed on the outermost layout).
- **Display**:
  - \`{"type":"metric","label":string,"value":scalar|formula,"unit"?:string,"tone"?:"good"|"warn"|"bad"|"accent","caption"?:string|formula}\`
  - \`{"type":"text"|"callout","text":string|formula,"tone"?:"info"|"good"|"warn"|"bad"|"muted"}\`
  - \`{"type":"progress","label"?:string,"percent":0..100|formula,"tone"?:"good"|"warn"|"bad"|"accent"}\` (or \`"value"\` + \`"max"\`)
  - \`{"type":"steps","items":[{"label":string,"detail"?:scalar|formula,"status"?:"done"|"active"|"pending"|"blocked"},...]}\` (1–8 items)
  - \`{"type":"sources","items":[{"label":string,"url":"https://..."},...]}\`
  - \`{"type":"badge","text":string|formula,"tone"?:"neutral"|"good"|"warn"|"bad"|"accent"}\` (an inline status tag; a table cell may also hold one)
  - \`{"type":"gauge","label"?:string,"value":number|formula,"max"?:number|formula,"unit"?:string,"tone"?:string,"shape"?:"ring"|"arc","caption"?:string}\`
  - \`{"type":"compare","columns":[{"label":string,"highlight"?:string,"pros"?:string[],"cons"?:string[],"fit"?:string,"recommended"?:boolean},...],"caption"?:string}\` (2 to 3 columns)
  - \`{"type":"wizard","id"?:string,"label"?:string,"children":[ViewNode,...]}\` (2 to 8 pages shown one at a time with previous/next and a progress row; the last page submits every input on the card, so use it in \`ask_view\` for a multi-page questionnaire)
  - \`{"type":"carousel","id"?:string,"label"?:string,"children":[ViewNode,...]}\` (a horizontally scrollable row of cards)
  - \`{"type":"calendar","id":string,"label"?:string,"view"?:"week"|"month","start"?:"YYYY-MM-DD","events":[{"id":string,"label":string,"date":"YYYY-MM-DD","time"?:"HH:MM","tone"?:"neutral"|"accent"|"success"|"warn"|"bad","detail"?:string},...],"caption"?:string}\` (a read-only schedule; the id holds the picked event id, or an empty selection, so a formula on the card can read it)
  - \`{"type":"decision","label"?:string,"options":[{"id":string,"label":string},...],"criteria":[{"id":string,"label":string,"weight":0..100},...],"scores":{"<optionId>":{"<criterionId>":number}},"caption"?:string}\` (a weighted matrix: each criterion weight is a slider, the weighted totals re-rank live and the leader is highlighted)
  - \`{"type":"image","src":string,"alt":string,"caption"?:string}\` and \`{"type":"gallery","images":[{"src":string,"alt":string,"caption"?:string},...],"caption"?:string}\` (\`src\` is an \`https://\` address or a relative image path inside the workspace, such as \`docs/plan.png\` — png, jpg, jpeg, gif, webp or avif, with no \`..\` segment; a picture that fails to load shows its alt text. \`beforeAfter\` still takes https only)
  - \`{"type":"beforeAfter","before":{"src"|"text":...,"alt"?:string,"label"?:string},"after":{...},"caption"?:string}\` (both sides pictures, or both sides text)
- **Table**: \`{"type":"table","columns":[{"key":string,"label":string},...],"rows":[[cell,...],...],"caption"?:string}\` (up to 8 columns, 50 rows; cells accept strings with inline Markdown, numbers, booleans, or formulas).
- **Chart**: \`{"type":"chart","kind":"bar"|"hbar"|"line"|"area"|"donut"|"funnel"|"waterfall"|"histogram","categories":[string,...],"series":[{"name"?:string,"values":[number|formula,...]},...],"unit"?:string,"caption"?:string}\` (\`donut\`, \`funnel\`, \`waterfall\` and \`histogram\` take 1 series; \`values.length\` must match \`categories.length\`; \`funnel\` and \`histogram\` take values from 0 up, and a \`waterfall\` series holds deltas whose bars carry the running total).
  - **Box plot**: \`{"type":"chart","kind":"boxplot","boxes":[{"label":string,"min":number,"q1":number,"median":number,"q3":number,"max":number},...],"unit"?:string,"caption"?:string}\` (takes \`boxes\` instead of \`categories\` and \`series\`; \`min <= q1 <= median <= q3 <= max\`).
- **Flow graph**: \`{"type":"flow","id"?:string,"nodes":[{"id":string,"label":string,"detail"?:string,"tone"?:"neutral"|"accent"|"success"|"warn"|"bad","emphasis"?:boolean,"x"?:number,"y"?:number},...],"edges":[{"source":string,"target":string,"label"?:string,"id"?:string,"tone"?:"neutral"|"accent"|"success"|"warn"|"bad","style"?:"solid"|"dashed"|"dotted","flow"?:"forward"|"reverse"|"none"},...],"caption"?:string}\` (omit \`x\`/\`y\` to use automatic topological layout).
- **Local inputs** (recompute formulas live on the card and submit together with \`form\` or \`submit\`; give every input a stable \`id\` matching \`[A-Za-z_][A-Za-z0-9_]*\`):
  - \`{"type":"slider","id":string,"label":string,"min":number,"max":number,"step"?:number,"value":number,"unit"?:string}\`
  - \`{"type":"number","id":string,"label":string,"min"?:number,"max"?:number,"step"?:number,"value":number,"unit"?:string}\`
  - \`{"type":"choice","id":string,"label":string,"options":[{"label":string,"value"?:scalar},...],"multi"?:boolean,"allowCustom"?:boolean,"customPlaceholder"?:string,"value"?:scalar|scalar[]}\` (when \`"multi":true\`, \`id\` binds to an array usable with \`count(id)\`, \`join(id, ", ")\`, and \`contains(id, v)\`)
  - \`{"type":"toggle","id":string,"label":string,"value":boolean}\`
  - \`{"type":"input","id":string,"label":string,"placeholder"?:string,"value"?:string,"multiline"?:boolean,"readOnly"?:boolean,"maxLength"?:number}\` (a local text field; formulas read it as text, e.g. \`length(note)\` and \`contains(note, "ship")\`)
  - \`{"type":"rank","id":string,"label":string,"items":[{"id":string,"label":string,"detail"?:string},...],"value"?:[string,...]}\` (drag a row or use its arrow buttons; the value is the ordered item ids)
  - \`{"type":"range","id":string,"label":string,"min":number,"max":number,"step"?:number,"value":[low,high],"unit"?:string}\`
  - \`{"type":"rating","id":string,"label":string,"max"?:2..10,"value":number}\` (stars up to 5, otherwise a 0–max scale)
  - \`{"type":"date","id":string,"label":string,"value":"YYYY-MM-DD"|["YYYY-MM-DD","YYYY-MM-DD"],"min"?:string,"max"?:string}\`
  - \`{"type":"likert","id":string,"label":string,"scale":[{"label":string,"value"?:number},...],"questions":[{"id":string,"label":string},...],"value"?:{"questionId":number}}\` (the value is one scale value per answered question)
- **Answer controls** (submit directly in \`ask_view\`/\`show_view\`, fill composer in \`deepui\`):
  - \`{"type":"options","id"?:string,"options":[{"label":string,"description"?:string},...],"multi"?:boolean,"allowCustom"?:boolean,"customPlaceholder"?:string}\`
  - \`{"type":"confirm","id"?:string,"confirmLabel"?:string,"cancelLabel"?:string}\` (place any prompt sentence in a sibling \`text\` node)
  - \`{"type":"actions","id"?:string,"actions":[{"label":string,"value"?:scalar,"tone"?:"primary"|"secondary"|"danger"},...]}\` (one button per action; the answer is the clicked button's value, so it replaces a two-button \`confirm\` with any number of choices)
  - \`{"type":"submit","id"?:string,"label"?:string}\` (submits all local input values on the card in one click)

For interactive coordinate plots (\`math\`), linked scatter brushing (\`explore\`), geographic maps (\`map\`), or multi-field text forms (\`form\`), load the \`deep-view\` skill first when available. Use Deep View forms strictly for non-sensitive inputs; collect credentials only through dedicated secret dialogs.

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
