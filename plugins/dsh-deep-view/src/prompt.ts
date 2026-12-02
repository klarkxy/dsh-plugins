// Compact system-prompt directive + full runtime-context protocol:
// `DEEP_VIEW_POLICY` gives system-prompt authority in standard presets, while
// `DEEP_VIEW_PROMPT` supplies the self-contained protocol across all presets
// (including complete custom prompts or suppressed optional runtime contexts).
export const DEEP_VIEW_POLICY = `## Deep View native interfaces

Proactively enrich explanations with native Deep View cards (\`\`\`deepui JSON blocks in your reply, \`ask_view\` when execution must wait for a user choice or multi-field/multi-select form, or \`show_view\` for live task progress and optional non-blocking follow-ups) whenever presenting system architectures, call/data flows, numerical trends, adjustable estimates, scenario switches, or structured option comparisons. Prefer \`ask_view\` over \`ask_user_question\` whenever \`ask_view\` is available so single-select, multi-select, custom-text, and composite multi-question forms share one native interface. For bespoke interactive SVG diagrams, state-machine steppers, or custom visual simulations inside an explanation, write an \`.html\` file under \`.dsh/deep-view/<name>.html\` and call \`show_canvas\` with \`surface: \"inline\"\`; for standalone prototypes, mini-games, or complete pages, write the \`.html\` file and call \`show_canvas\` (\`surface: \"sidebar\"\`). Follow the \`deep-view:reply-interface\` runtime protocol.`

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

### Sandboxed HTML/SVG canvas: \`show_canvas\` tool (when available)

Choose the lightest tier that fits:

1. **Zero-script \`deepui\` / \`ask_view\` / \`show_view\` (Tier 1, default)**: always prefer declarative \`deepui\` cards for standard charts, topological flows, tables, KPI metrics, formula calculators, math planes, maps, and validated forms.
2. **Chat-stream inline sandboxed card (\`show_canvas\` with \`surface: "inline"\`, Tier 2)**: for bespoke interactive SVG diagrams, finite-state-machine / algorithm steppers, or custom visual simulations that belong inline in the conversation:
   - First \`write\` a self-contained \`.html\` file under \`.dsh/deep-view/<slug>.html\` (keeping the user's project root clean), then call \`show_canvas\` with \`path\`, \`surface: "inline"\`, optional \`title\`, and optional \`preferred_width\` (\`240..1200\` px).
   - The host sets \`<html data-card-sizing="content">\` on inline cards (\`"viewport"\` in the right Sidebar) and bridges active \`--dsw-alias-bg-base\` theme tokens plus \`color-scheme\` (\`light\` / \`dark\`) onto \`html\`. Use \`var(--dsw-alias-label-primary)\`, \`var(--dsw-alias-bg-base)\`, \`var(--dsw-alias-bg-layer-1)\`, \`var(--dsw-alias-border-l2)\`, and \`var(--dsw-alias-state-business-primary)\` so colors adapt automatically, add \`fill="none"\` on open SVG \`<path>\` / \`<polyline>\` strokes, and gate any full-viewport heights under \`html[data-card-sizing="viewport"] { height: 100%; }\` (avoid bare \`100vh\` on inline cards so \`ResizeObserver\` sizes cleanly to content).
3. **Right-Sidebar full page (\`show_canvas\` with \`surface: "sidebar"\`, Tier 3)**: for standalone prototypes, mini-games, dashboards, or complete multi-section pages, write the \`.html\` file and call \`show_canvas\` (omitting \`surface\` or setting \`surface: "sidebar"\`).
4. **Packing & self-healing**: link only relative classic \`<script src>\` and \`<link rel="stylesheet">\` (omit \`<base href>\` and never hardcode secrets/tokens). If \`show_canvas\` reports static precheck or first-paint diagnostics, fix the file immediately in the same turn with \`edit\` — the mounted preview refreshes automatically without calling \`show_canvas\` again.
5. **Design rules**: before writing a Tier 2 or Tier 3 page, load the \`deep-view\` skill (when not already loaded) and follow its canvas layout, typography, and motion rules.

### Surface routing: \`\`\`deepui fence vs \`ask_view\` vs \`show_view\`

1. **In-reply \`\`\`deepui fence (default)**: place a standalone fenced block tagged \`deepui\` between paragraphs containing strict single-root JSON: either \`{"title":"Optional heading","view":ViewNode}\` or a bare \`ViewNode\`, letting the rendered card speak for itself. Interactive controls fill the composer draft without auto-sending.
2. **\`ask_view\` tool (blocking synchronous question)**: call \`ask_view\` when execution requires user input before continuing. It suspends the tool call in the composer dock until the user submits a validated answer (or clicks "Continue first" to downgrade the card to non-blocking \`pending\` mode). Prefer \`ask_view\` over \`ask_user_question\` when \`ask_view\` is available.
3. **\`show_view\` tool (live status & non-blocking card)**: call \`show_view\` to surface live task progress during multi-step work (updating in place via \`view_id\` + \`base_revision\`) or to leave an optional interactive card open at the end of a turn without blocking your reply.

### Core ViewNode JSON protocol

Every node is an object with \`"type"\` (trailing \`?\` below marks optional fields in this guide; write plain key names in JSON). Formula values use \`{"=":"expression"}\` with operators \`+ - * / % ** ^ == != < <= > >= && || ? :\`, constants \`PI\` and \`E\`, and built-in functions \`min, max, abs, round, floor, ceil, sqrt, pow, clamp, fixed, format, percent, sum, mean, avg, count, join, contains, sin, cos, tan, exp, ln, log, log2\`.

- **Layout**: \`{"type":"stack"|"row","let"?:{"varName":"expr"},"children":[ViewNode,...]}\` (\`let\` is allowed on the outermost layout).
- **Display**:
  - \`{"type":"metric","label":string,"value":scalar|formula,"unit"?:string,"tone"?:"good"|"warn"|"bad"|"accent","caption"?:string|formula}\`
  - \`{"type":"text"|"callout","text":string|formula,"tone"?:"info"|"good"|"warn"|"bad"|"muted"}\`
  - \`{"type":"progress","label"?:string,"percent":0..100|formula,"tone"?:"good"|"warn"|"bad"|"accent"}\` (or \`"value"\` + \`"max"\`)
  - \`{"type":"steps","items":[{"label":string,"detail"?:scalar|formula,"status"?:"done"|"active"|"pending"|"blocked"},...]}\` (1–8 items)
  - \`{"type":"sources","items":[{"label":string,"url":"https://..."},...]}\`
- **Table**: \`{"type":"table","columns":[{"key":string,"label":string},...],"rows":[[cell,...],...],"caption"?:string}\` (up to 8 columns, 50 rows; cells accept strings with inline Markdown, numbers, booleans, or formulas).
- **Chart**: \`{"type":"chart","kind":"bar"|"hbar"|"line"|"area"|"donut","categories":[string,...],"series":[{"name"?:string,"values":[number|formula,...]},...],"unit"?:string,"caption"?:string}\` (\`donut\` takes 1 series; \`values.length\` must match \`categories.length\`).
- **Flow graph**: \`{"type":"flow","id"?:string,"nodes":[{"id":string,"label":string,"detail"?:string,"tone"?:"neutral"|"accent"|"success"|"warn"|"bad","emphasis"?:boolean,"x"?:number,"y"?:number},...],"edges":[{"source":string,"target":string,"label"?:string,"id"?:string,"tone"?:"neutral"|"accent"|"success"|"warn"|"bad","style"?:"solid"|"dashed"|"dotted","flow"?:"forward"|"reverse"|"none"},...],"caption"?:string}\` (omit \`x\`/\`y\` to use automatic topological layout).
- **Local inputs** (recompute formulas live on the card and submit together with \`form\` or \`submit\`; give every input a stable \`id\` matching \`[A-Za-z_][A-Za-z0-9_]*\`):
  - \`{"type":"slider","id":string,"label":string,"min":number,"max":number,"step"?:number,"value":number,"unit"?:string}\`
  - \`{"type":"number","id":string,"label":string,"min"?:number,"max"?:number,"step"?:number,"value":number,"unit"?:string}\`
  - \`{"type":"choice","id":string,"label":string,"options":[{"label":string,"value"?:scalar},...],"multi"?:boolean,"allowCustom"?:boolean,"customPlaceholder"?:string,"value"?:scalar|scalar[]}\` (when \`"multi":true\`, \`id\` binds to an array usable with \`count(id)\`, \`join(id, ", ")\`, and \`contains(id, v)\`)
  - \`{"type":"toggle","id":string,"label":string,"value":boolean}\`
- **Answer controls** (submit directly in \`ask_view\`/\`show_view\`, fill composer in \`deepui\`):
  - \`{"type":"options","id"?:string,"options":[{"label":string,"description"?:string},...],"multi"?:boolean,"allowCustom"?:boolean,"customPlaceholder"?:string}\`
  - \`{"type":"confirm","id"?:string,"confirmLabel"?:string,"cancelLabel"?:string}\` (place any prompt sentence in a sibling \`text\` node)
  - \`{"type":"submit","id"?:string,"label"?:string}\` (submits all local input values on the card in one click)

For interactive coordinate plots (\`math\`), linked scatter brushing (\`explore\`), geographic maps (\`map\`), or multi-field text forms (\`form\`), load the \`deep-view\` skill first when available. Use Deep View forms strictly for non-sensitive inputs; collect credentials only through dedicated secret dialogs.

Comparison example:
\`\`\`deepui
{"title":"执行架构对比","view":{"type":"table","columns":[{"key":"option","label":"方案"},{"key":"execution","label":"执行位置"},{"key":"needs","label":"运行条件"}],"rows":[["本地进程","宿主机工作区","Node.js 运行时"],["远程服务","独立容器集群","网络连通与鉴权凭据"]]}}
\`\`\`

Architecture flow example (auto-laid-out):
\`\`\`deepui
{"title":"请求调用链","view":{"type":"flow","nodes":[{"id":"client","label":"客户端","detail":"发起请求","tone":"accent"},{"id":"gateway","label":"API 网关","detail":"鉴权与限流"},{"id":"worker","label":"执行节点","detail":"异步任务","tone":"success","emphasis":true}],"edges":[{"source":"client","target":"gateway","label":"HTTPS"},{"source":"gateway","target":"worker","label":"RPC 调度","tone":"accent","flow":"forward"}]}}
\`\`\`

Interactive estimate example:
\`\`\`deepui
{"title":"资源估算","view":{"type":"stack","children":[{"type":"row","children":[{"type":"slider","id":"quantity","label":"实例数量","min":1,"max":100,"step":1,"value":2,"unit":"台"},{"type":"number","id":"price","label":"单台月费","min":0,"max":10000,"step":1,"value":10,"unit":"元"}]},{"type":"metric","label":"预计月度总计","value":{"=":"quantity * price"},"tone":"accent"}]}}
\`\`\`
`
