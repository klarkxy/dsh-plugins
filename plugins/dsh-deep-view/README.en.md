# Deep View intelligent UI

<!-- release-state-note -->

[简体中文](README.md) / English

Compose native charts, tables, workflow steps, metrics, workspace images, interactive math, node graphs, maps, and adjustable estimates directly inside assistant replies, then turn interactions into answers. Ordinary Markdown prose flows naturally around each interface.

## Demo

![Line-by-line deepui-lang streaming: unresolved references hold shape-matched skeletons and settle in place as definitions arrive](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue77-skeleton-76182d7.gif)

![Inline deepui-html sandboxed card streaming in place and running its script once the fence closes](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-issue78-inline-html-9e49b03.gif)

![Flow card: animated tone-coloured edges and glowing nodes; hovering a node dims everything unrelated](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-flow-3d8d582.gif)

![The model writes HTML and opens a Deep View canvas, then fills the composer with a preview error and fixes it](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/deep-view-canvas-live.gif)

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-deep-view.svg)](https://www.npmjs.com/package/@klarkxy/dsh-deep-view)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-deep-view
```

Replace `web` with your profile name and restart the profile after installing.

## Usage

Restart the profile and reload the page after installing or updating so the frontend rendering components load. The package includes both the Host and Web Client halves; no account or API key is required.

Ask naturally for architecture breakdowns, call flows, trends, comparisons, adjustable budgets, workspace image displays, interactive math plots, or maps without naming Deep View. In user-facing conversations, the plugin provides proactive selection guidance and concise syntax rules so the model uses node graphs, charts, embedded workspace images, and live inputs where helpful while keeping ordinary Markdown prose natural.

Once enabled in a profile, user-facing sessions share the same protocol across ordinary chat, plan mode, and PTC execution. The on-demand `deep-view` skill supplies detailed schemas and examples for `math`, `map`, `scatter` click filtering, `flow` groups, inline `deepui-html` cards, `show_canvas` visual/motion guidelines, and the sandbox runtime SDK (`window.dv`). You can request plain text or Markdown only at any time; delegated subagents do not receive proactive interface guidance.

### Interface Surfaces and Question Modes

- **Reply interfaces (`deepui` fence)**: The model embeds line-by-line `deepui-lang` declarations between paragraphs (`name = expression`), growing valid nodes while streaming and holding unresolved references with shape-matched skeletons until definitions arrive. Answer actions write to the composer via **Fill composer** and collapse the card to a single-line summary bar for review before sending.
- **Blocking questions (`ask_view` tool)**: Suspends execution in the composer dock until you submit a validated answer, or downgrade to asynchronous pending mode via **Continue first**. Set `replaceNativeAskUser: true` in plugin config to restrict builtin `ask_user_question`.
- **Task & non-blocking views (`show_view` tool)**: Displays live multi-step progress before prose appears, or leaves a non-blocking interactive card open at the end of a turn; incremental `deepui-lang` updates only send changed statements.
- **Inline HTML cards (`deepui-html` fence)**: Lets the model emit self-contained HTML fragments inline without workspace files. Streaming waits for an opening `<style>` block to close before first reveal to prevent unstyled flashes, supports initial height hints, patches DOM in place via DOM diff, and activates `<script>` tags and inline event handlers once the fence closes inside an opaque `sandbox="allow-scripts"` iframe (with light/dark adaptive SVG and semantic color ramps, no network access, no "Show coding view" requirement, and a **Download HTML** button on completed cards for offline standalone export).
- **Sandboxed canvas preview (`show_canvas` tool)**: Opens workspace `.html`/`.htm` files in the right Sidebar (`surface: "sidebar"`). Write the file once and call `show_canvas`; subsequent edits to the HTML or packed relative `.js`, `.css`, and static image files reload the preview automatically.
- **Sandbox runtime SDK & preset styles**: Both `deepui-html` and `show_canvas` carry `window.dv` (`dv.ask` to fill the composer draft with optional interaction context without sending, `dv.getState` / `dv.setState` to preserve card UI state across `show_canvas` reloads, `dv.theme` / `dv.onThemeChange`, `dv.openSidebar`, and `dv.reportError`) plus a lightweight `.dvui-root` stylesheet and adaptive SVG semantic color classes built on bridged `--dsw-*` tokens, all working offline.

### Canvas Preview

- **Dual sizing & theme bridge**: Sandboxed frames stay opaque (`allow-scripts`, never `allow-same-origin`), apply `data-card-sizing="content|viewport"`, provide a system sans-serif font stack and in-memory Storage fallback, bridge official `--dsw-*` theme tokens and `color-scheme` live, and replace broken `<img>` elements with `alt` placeholders.
- **Coding-view switch & diagnostics**: Workspace previews via `show_canvas` follow the host "Show coding view" setting. Runtime errors and static precheck diagnostics (syntax, missing relative assets, unfilled open `<svg>` paths, redacted credential checks, and bounded first-paint probes) surface in a dismissable error bar so the model can self-heal via `edit` or the user can click **Fill composer**.

### Components, Interactive Views, and Formulas

- **24 native components & 9 SVG chart kinds**:
  - Layouts: `stack`, `row`, `tabs` (2–8 labelled panels; outermost `stack`/`row` holds reactive `let` bindings and local `State`, and every component supports `when` conditional visibility)
  - Display: `text`, `callout`, `badge`, `metric` (`delta`, `trend`, `target`), `progress` (`segments`, `variant: "ring"`), `steps`, `sources`, `table` (inline Markdown cells, column formats, `sortable`, `highlightRows`, `freezeFirstColumn`), `image` (workspace-relative image paths read via Host or `https` URLs, with `alt` fallback)
  - Charts: native SVG `bar`, `hbar`, `line`, `area`, `donut`, `sparkline`, `histogram`, `waterfall`, plus click-to-select category `scatter` plots, with table toggle and data copy
  - Interactive & rich: `flow` (React Flow + dagre layered layout, groups, animated edges, node selection), `math` (Mafs coordinate plane with draggable points & curves), `map` (MapLibre basemap + accessible location list), `slider`, `number`, `choice` (single, `multi`, `allowCustom`), `toggle`, `input`, `action` (local state & input preset buttons that update in place without submitting a reply), `options`, `submit`; built-in formulas include `currency` and `compact` formatting
- **Copy as Markdown table**: Cards containing a table or chart offer **Copy as Markdown table** in the header bar.
- **Element follow-ups & selection popover**: "Ask this" buttons on flow nodes, chart items, table rows, and map locations fill the composer draft with contextual prompts; selecting text in finished replies offers **Explain / Draw / Example**.
- **Historical compatibility**: Past transcripts containing retired components or chart kinds render calmly as read-only summary cards with expandable source instead of failing.

## Limitations

- **Declarative controls & bounds**: Native `deepui`, `show_view`, and `ask_view` cards run no arbitrary JavaScript or HTML and enforce limits on component count, depth, rows, graph nodes/edges, and map locations. `map` uses OpenFreeMap light/dark styles with OpenStreetMap attribution; if offline or without WebGL, the location list stays usable.
- **Session & lifecycle boundaries**: Only live user-facing root/ordinary-fork sessions can submit direct `ask_view` / `show_view` answers; in-memory pending views clear on restart while saved messages remain in session history. Never collect passwords or tokens in Deep View cards.
- **Sandbox isolation**: `deepui-html` and `show_canvas` run in opaque `sandbox="allow-scripts"` frames. `deepui-html` caps at 131072 characters, blocks external URLs and `javascript:` links, holds scripts and inline event handlers inert while streaming, and activates them once on close. `show_canvas` packs direct relative classic `<script src>`, `<link rel="stylesheet">`, and static `<img src>` tags only (local ES module relative imports are not packed). `dv.ask` fills drafts without sending; `dv.openSidebar` requires a `show_canvas` sidebar target.

## Attribution

See [NOTICE](NOTICE) for upstream sources and bundled third-party notices, including `deepui-lang` parsing ported from [OpenUI Lang](https://github.com/thesysdev/openui) (MIT), sizing/precheck concepts from [liliMozi/showcard](https://github.com/liliMozi/showcard), canvas visual/motion guidelines from [google-gemini/demolab](https://github.com/google-gemini/demolab) (Apache-2.0), and inline DOM diffing via [morphdom](https://github.com/patrick-steele-idem/morphdom) (MIT).

## License

[Apache License 2.0](LICENSE)
