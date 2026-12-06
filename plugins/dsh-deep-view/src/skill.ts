import { DEEP_VIEW_PROMPT } from './prompt.ts'

// The "Canvas visual and motion discipline" section is condensed from
// google-gemini/demolab skills/gemini-frontend-design/SKILL.md (commit
// 6a5e364114af46a31afd64f833a41e3d83271da6), Copyright Google LLC, licensed
// under the Apache License, Version 2.0: https://www.apache.org/licenses/LICENSE-2.0
// Changes: rewritten for single-file show_canvas sandbox pages and host theme
// tokens; model-specific palette corrections, image generation, and dev-server
// screenshot review are omitted.

export const DEEP_VIEW_SKILL_DESCRIPTION = 'Deep View reference for interactive math planes (math), linked scatter data exploration (explore), geographic maps (map), composite multi-select/multi-field forms (choice/form/submit), blocking ask_view vs non-blocking show_view, view revisions, inline HTML cards (deepui-html / show_widget), the sandbox runtime SDK (window.dv) with its preset design system, and visual/motion rules for show_canvas pages. 中文：交互数学图、联动散点探索、地图、多选复合表单、内联 HTML 卡片、沙箱运行时 SDK（window.dv）与预置设计系统、show_canvas 页面排版动效规范参考。'

export const DEEP_VIEW_SKILL = `# Deep View reference

Everyday reply interfaces (\`flow\`, \`chart\`, \`table\`, \`metric\`, \`steps\`, \`slider\`, \`number\`, \`choice\`, \`toggle\`, \`options\`, \`confirm\`, \`submit\`) work directly from the supplied reply-interface context. Render specialized rich canvases, multi-field composite forms, and view revisions directly from this self-contained reference.

${DEEP_VIEW_PROMPT}

## Specialized rich canvases

- **Interactive math (\`math\`)**: \`{"type":"math","id":string,"mathPoints":[{"id":string,"label"?:string,"x":number,"y":number,"constrain"?:"free"|"horizontal"|"vertical"},...],"curves"?:[{"label"?:string,"expression":string},...],"domain"?:[min,max],"range"?:[min,max],"caption"?:string}\`.
  - Requires 1–4 \`mathPoints\` and at most 4 \`curves\`.
  - Each point \`p\` publishes live \`pX\` and \`pY\` numeric bindings to formulas and curve expressions; \`x\` is the curve's free variable (e.g. \`"aX * x^2 + sin(PI * x)"\`). Curves can also read any slider/input \`id\` (above or below the plot) and outermost \`let\` names.
- **Linked data exploration (\`explore\`)**: \`{"type":"explore","id":string,"data":[{"col":scalar,...},...],"xKey":string,"yKey":string,"colorKey"?:string,"select"?:"point"|"interval","caption"?:string}\`.
  - Accepts 1–200 flat scalar rows with \`[A-Za-z_][A-Za-z0-9_]*\` field keys; \`xKey\` and \`yKey\` must hold finite numbers.
  - \`"point"\` (default) exposes an array of selected category values (\`colorKey ?? xKey\`), usable with \`count(id)\` or \`join(id)\`; \`"interval"\` exposes \`{xKey:[low,high], yKey:[low,high]}\`. Use \`chart\` instead when static bars/lines suffice.
- **Places and routes (\`map\`)**: \`{"type":"map","id":string,"locations":[{"id":string,"label":string,"detail"?:string,"coordinates":[longitude,latitude]},...],"routes"?:[{"label"?:string,"coordinates":[[lng,lat],...]},...],"center"?:[lng,lat],"zoom"?:0..22,"caption"?:string}\`.
  - Coordinates are \`[longitude, latitude]\` (1–60 public, non-sensitive locations, up to 8 routes). Exposes the selected location \`id\` (or \`""\` when unselected), with an accessible location list rendered below the world basemap.

## Composite multi-select forms, \`ask_view\` vs \`show_view\` & view revisions

- **\`form\`**: \`{"type":"form","id":string,"fields":[{"id":string,"label":string,"placeholder"?:string,"value"?:string,"multiline"?:boolean,"readOnly"?:boolean},...],"submitLabel"?:string,"cancelLabel"?:string}\` (up to 6 fields; can be stacked with \`choice\`, \`slider\`, \`number\`, and \`toggle\` inputs so all answers submit together).
- **\`submit\`**: \`{"type":"submit","id":string,"label"?:string}\` — submits all current local input values (\`slider\`, \`number\`, \`choice\` including \`multi\`/\`allowCustom\`, \`toggle\`, \`math\`, \`flow\`, \`explore\`, \`map\`) in one validated action.

Choose \`ask_view\` when your current turn needs the user's answer before continuing (the card docks above the composer and resolves \`ask_view\` directly with \`status: "answered"\`, \`values\`, and \`answer\`; if the user clicks "Continue first", \`ask_view\` resolves immediately with \`status: "pending"\` while leaving the card open for an asynchronous reply). Choose \`show_view\` for live progress updates (\`view_id\` + \`base_revision\`) or optional non-blocking cards at the end of a turn. When declarative \`ViewNode\` widgets cannot express a bespoke interactive SVG stepper or custom visual simulation, write \`.dsh/deep-view/<slug>.html\` and call \`show_canvas\` with \`surface: \"inline\"\` (keeping \`sandbox=\"allow-scripts\"\` opaque isolation, \`data-card-sizing=\"content\"\`, and host \`--dsw-alias-bg-base\` theme tokens). Each session keeps one active answer card at a time; a new ordinary user message supersedes an unanswered card.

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
- **Static first, script last**: a \`\`\`deepui-html fence renders the HTML that has arrived while you write it and runs every \`<script>\` once, after the fence closes; \`show_widget\` mounts the card when its result returns and runs its scripts once at that mount. Build the DOM statically, give scripted elements stable \`id\`s, and keep all behaviour in one script at the end.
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
{"title":"云资源月度预算","view":{"type":"stack","let":{"tierRate":"tier == 'pro' ? 1.6 : 1","total":"round(nodes * hours * 0.8 * tierRate, 0)"},"children":[{"type":"choice","id":"tier","label":"规格档位","options":[{"label":"标准版","value":"std"},{"label":"高性能版","value":"pro"}],"value":"std"},{"type":"slider","id":"nodes","label":"节点数","min":1,"max":16,"step":1,"value":4,"unit":"个"},{"type":"slider","id":"hours","label":"日均运行时长","min":1,"max":24,"step":1,"value":12,"unit":"小时"},{"type":"metric","label":"预计日成本","value":{"=":"format(total, 0) + ' 元'"},"tone":"accent"}]}}
\`\`\`

A composite multi-question form combining multi-select \`choice\` + custom option, single \`choice\`, and \`form\` notes:

\`\`\`deepui
{"title":"技术方案确认","view":{"type":"stack","children":[{"type":"choice","id":"features","label":"需要启用的模块（可多选）","multi":true,"allowCustom":true,"customPlaceholder":"补充其他模块","options":[{"label":"增量缓存","value":"cache"},{"label":"审计日志","value":"audit"},{"label":"自动回滚","value":"rollback"}],"value":["cache"]},{"type":"choice","id":"env","label":"目标部署环境","options":[{"label":"预发环境","value":"staging"},{"label":"生产环境","value":"prod"}],"value":"staging"},{"type":"text","tone":"muted","text":{"=":"'当前已选 ' + count(features) + ' 个模块'"}},{"type":"form","id":"confirm_spec","submitLabel":"提交配置","fields":[{"id":"note","label":"补充约束","placeholder":"可选填写窗口期或兼容要求"}]}]}}
\`\`\`

An interactive parabola whose curvature follows draggable point A and slider \`offset\`:

\`\`\`deepui
{"title":"二次函数探索","view":{"type":"stack","children":[{"type":"math","id":"plot","mathPoints":[{"id":"a","label":"A","x":1,"y":2}],"curves":[{"label":"f(x)","expression":"aX * x^2 + offset"}],"domain":[-5,5],"range":[-6,10]},{"type":"slider","id":"offset","label":"常数项截距","min":-4,"max":4,"step":0.5,"value":0},{"type":"row","children":[{"type":"metric","label":"二次项系数","value":{"=":"fixed(aX, 2)"}},{"type":"metric","label":"f(2) 当前值","value":{"=":"fixed(aX * 2^2 + offset, 2)"},"tone":"good"}]}]}}
\`\`\`

An optional next-step picker with custom answer input at the end of a reply:

\`\`\`deepui
{"type":"options","id":"next","multi":true,"allowCustom":true,"customPlaceholder":"或者输入其他关注点","options":[{"label":"生成隔离验收脚本","description":"输出可直接运行的 Playwright 测试用例"},{"label":"查看完整配置项","description":"展开高级参数与默认值表"}]}
\`\`\`

A confirmation prompt with explanatory text:

\`\`\`deepui
{"type":"stack","children":[{"type":"text","text":"是否按这组参数继续生成迁移计划？"},{"type":"confirm","id":"plan","confirmLabel":"继续生成","cancelLabel":"暂不继续"}]}
\`\`\`

The same rich canvases and the composite form in deepui-lang, the preferred fence form:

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

A linked scatter exploration whose selection feeds a formula:

\`\`\`deepui
title = "散点探索"
root = Stack([plot, picked])
plot = Explore({id: "plot", data: [{day: 1, cost: 12, team: "A"}, {day: 2, cost: 18, team: "B"}], xKey: "day", yKey: "cost", colorKey: "team"})
picked = Text("已选 " + count(plot) + " 个点")
\`\`\`

A two-stop route whose selected location feeds a formula:

\`\`\`deepui
title = "行程地图"
root = Stack([route, picked])
route = Map({id: "route", center: [116.4, 39.9], zoom: 10, locations: [{id: "beijing", label: "北京", detail: "起点", coordinates: [116.4, 39.9]}, {id: "tianjin", label: "天津", coordinates: [117.2, 39.1]}], routes: [{label: "高铁", coordinates: [[116.4, 39.9], [117.2, 39.1]]}]})
picked = Text("已选地点：" + route)
\`\`\`

A composite multi-question form combining multi-select \`choice\`, single \`choice\`, and \`form\` notes:

\`\`\`deepui
title = "技术方案确认"
root = Stack([features, env, summary, spec])
features = Choice("需要启用的模块（可多选）", [Option("增量缓存", "cache"), Option("审计日志", "audit"), Option("自动回滚", "rollback")], ["cache"], {multi: true, allowCustom: true, customPlaceholder: "补充其他模块"})
env = Choice("目标部署环境", [Option("预发环境", "staging"), Option("生产环境", "prod")], "staging")
summary = Text("当前已选 " + count(features) + " 个模块", {tone: "muted"})
spec = Form([note], "提交配置")
note = Field("补充约束", "可选填写窗口期或兼容要求")
\`\`\`
`
