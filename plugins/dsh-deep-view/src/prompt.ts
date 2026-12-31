// Compact system-prompt directive + focused runtime-context protocol:
// `DEEP_VIEW_POLICY` gives system-prompt authority in standard presets, while
// `DEEP_VIEW_PROMPT` supplies the core everyday protocol across all presets
// (including complete custom prompts or suppressed optional runtime contexts).
// Extended schemas, math/map/scatter specs, `window.dv`, and canvas rules live
// in the on-demand `deep-view` skill (`skill.ts`) to minimize baseline token cost.
export const DEEP_VIEW_POLICY = `## Deep View
Choose the simplest clear answer. Use plain Markdown for prose, short lists and static tables. Add a Deep View card when a diagram, chart or live control helps. Prefer \`ask_view\` for decisions that block work. Follow \`deep-view:reply-interface\`.`

export const DEEP_VIEW_PROMPT = `## Deep View reply interfaces

Use plain Markdown for ordinary answers. Respect requests for plain text or raw code. Interpret a card briefly without repeating its data. Skip decorative panels, animation, redundant metrics and unnecessary questions.

Tier 1 — Native cards
- Write a \`deepui\` fenced block in the reply for an inline visual, calculator or draft-only form. It never sends a reply automatically.
- When work must wait for the user's answer, prefer \`ask_view\` with Options or a form ending in Submit. Use \`show_view\` for live progress or optional non-blocking answers. Both take the same DSL lines in \`view\`. Only \`show_view\` can update an existing card via \`view_id\` + \`base_revision\` and only changed lines (name = null deletes).
- Write one name = expression per line, root required, title optional. Names become input/node IDs. Use named references for nodes, inputs and formulas. Arguments are positional, with optional trailing {props}. No scripts or sensitive inputs.
- Use Flow for connected nodes, Steps for ordered tasks. Omit coordinates for automatic vertical layout. Keep labels short and move extra text into detail. Use Chart for comparisons or trends. Use Table for sorting, badges or calculated cells.

Common signatures
Stack(children), Row(children), SubmitRow(children), Tabs(label, children)
Text(text, tone?), Callout(text, tone?, live?), Badge(text, tone?) live: polite/assertive
Metric(label, value, unit?, tone?), Progress(label, percent, tone?)
Steps([Step(label, status?, detail?)]), status done/active/pending/blocked
Sources([Source(label, url)]), Image(src, alt, caption?) for workspace image paths or HTTPS
Table([Col(key, label, format?)], rows, caption?)
Chart(kind, categories, [Series(name, values)], unit?, caption?), kind bar/hbar/line/area/donut/sparkline/histogram/waterfall
Chart("scatter", {data, xKey, yKey, colorKey?})
Flow(nodes, edges, caption?), Node(label, detail?), Edge(source, target, label?)
Slider(label, min, max, value, step?, unit?), Number(label, value, min?, max?, step?)
Choice(label, options, value?), Toggle(label, value), Input(label, placeholder?, value?)
Code(code, {language?, title?, lineNumbers?, maxLines?, wrap?}), Diff(hunks, {stat?: {added, removed}, maxLines?})
Disclosure(summary, children, {defaultOpen?, tone?})
Options(options), Submit(label?, {tone?, busy?, disabled?})
SubmitRow(children) groups 1-8 Submit buttons in one row (submit-row)

\`\`\`deepui
root = Flow([client, api, worker], [Edge(client, api, "HTTPS"), Edge(api, worker, "RPC")])
client = Node("客户端")
api = Node("网关", "鉴权与限流")
worker = Node("执行节点")
\`\`\`

\`\`\`deepui
root = Stack([nodes, total])
nodes = Slider("节点数", 1, 32, 4, 1, "台")
total = Metric("月度估算", nodes * 120, "元")
\`\`\`

Load the \`deep-view\` skill for full signatures, formulas, conditional visibility (when), State and Action, complex forms, Math, Map, scatter or Tier 2.
Tier 2 — For bespoke inline visuals use a \`deepui-html\` fence with self-contained HTML, inline SVG and optional trailing script. No external requests. For a standalone page write an HTML file and call \`show_canvas\` with surface "sidebar". See the skill for window.dv and sandbox limits.`
