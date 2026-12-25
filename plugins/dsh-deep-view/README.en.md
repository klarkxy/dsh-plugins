# Deep View intelligent UI

<!-- release-state-note -->

[简体中文](README.md) / English

Stream native charts, node graphs, interactive math, maps, inline HTML cards, and right-sidebar canvas prototypes inside assistant replies, then turn interactions directly into answers.

![Line-by-line deepui-lang streaming: shape-matched skeletons settle in place as definitions arrive](docs/streaming-skeleton.gif)

## Showcase

| Dark-theme cards & live estimator | 9 SVG charts, math, map & rich inputs |
| --- | --- |
| ![Dark-theme KPIs, multi-series trend chart, steps, and interactive slider estimator](docs/cards-overview.gif) | ![Nine native SVG chart kinds, Mafs interactive math, MapLibre map, and interactive controls](docs/charts-and-inputs.gif) |

| Animated flow graph & hover focus | Live sidebar canvas & error-to-composer |
| --- | --- |
| ![Flow graph with animated tone-coloured edges and hover dimming](docs/flow-graph.gif) | ![Right-sidebar HTML canvas preview surfacing a runtime error and filling the composer](docs/canvas-live.gif) |

## Capabilities

| Surface | Best for | Interaction |
| --- | --- | --- |
| **`deepui` reply cards** | Architecture graphs, trends, comparisons, adjustable estimates (24 native components + 9 SVG charts) | Streams with shape-matched skeletons; **Fill composer** writes a draft for review before sending |
| **`ask_view` / `show_view`** | Blocking multi-question decisions or non-blocking live progress views | Submits directly to resume the turn, or **Continue first** to defer asynchronously |
| **`deepui-html` inline cards** | Self-contained custom visuals without creating workspace files | Grows in place inside an opaque sandbox with theme sync and one-click **Download HTML** |
| **`show_canvas` sidebar canvas** | Full-height HTML/SVG prototypes, dashboards, and interactive pages | Auto-reloads on edits; runtime error bar offers one-click **Fill composer** to self-heal |
| **Element follow-ups & text popover** | Drilling into a node, chart point, table row, or reply excerpt | **Ask this** or text selection (**Explain / Draw / Example**) fills the composer draft |

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-deep-view.svg)](https://www.npmjs.com/package/@klarkxy/dsh-deep-view)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-deep-view
```

Replace `web` with your profile name, then restart the profile and reload the page (no account or API key required).

## Usage

1. Restart the profile and reload the page after installing or updating so the frontend renderer loads (includes both Host and Web Client halves; no account or API key required).
2. Ask naturally for architecture breakdowns, trend charts, comparisons, adjustable estimates, math plots, maps, or HTML prototypes — no need to name Deep View.
3. Adjust controls live and send results via **Fill composer**, **Submit**, or **Copy as Markdown table**; ask for plain text anytime, or set `replaceNativeAskUser: true` in plugin config to route native questions through Deep View.

## Limitations

- Declarative cards run no arbitrary JavaScript and enforce item/depth bounds; never collect passwords, secrets, or tokens in cards.
- `map` uses OpenFreeMap basemaps and WebGL; offline or without WebGL, the location list stays usable.
- In-memory pending views clear on restart, while saved cards and transcripts remain visible in session history.
- `deepui-html` and `show_canvas` run in opaque `sandbox="allow-scripts"` frames without network access (`deepui-html` source is capped at 131072 characters); `show_canvas` packs direct relative classic scripts, stylesheets, and static images only (no local ES module relative imports).

## Attribution

See [NOTICE](NOTICE) for upstream sources and third-party component notices.

## License

[Apache License 2.0](LICENSE)
