# Tool trajectory

<!-- release-state-note -->

[简体中文](README.md) / English

Render contiguous tool calls in conversation as a Git-style trajectory while keeping DeepSeek Harness's native tool rows and expanded cards (terminals, diffs, search results, file previews, and other plugins' tool views), with coloured parallel lanes and double-ring subtasks on the left rail.

![Interactive tool trajectory: expanding search parameters, subtask prompt, colour-coded edit diff, and test output](docs/demo.gif)

## Showcase

| Light theme · parallel lanes, subtask & edit diff | Dark theme · command output & live/queued states |
| --- | --- |
| ![Light-theme tool trajectory showing Parallel ×3 lanes, concentric subtask node, and expanded edit diff](docs/trajectory-light.png) | ![Dark-theme tool trajectory showing expanded command output, 12-line toggle, and Running/Queued states](docs/trajectory-dark.png) |

## Visual Legend

| Cue | Meaning |
| --- | --- |
| **Coloured side lane + `Parallel ×N`** | Overlapping calls in the same step branch onto side lanes and merge back when settled |
| **Double ring (Subtask)** | Marks delegated subtasks whose nested calls can branch again |
| **Diamond + `+N −M`** | File edits and patches with line counts; click to inspect diffs |
| **Pulse / Hollow dot / Red badge** | Indicates **Running**, trunk-queued **Queued**, or **Failed** calls |

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-tool-graph.svg)](https://www.npmjs.com/package/@klarkxy/dsh-tool-graph)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-tool-graph
```

Replace `web` with your profile name, then restart that profile or reload the page.

## Usage

1. Once enabled, adjacent top-level tool calls merge into one trajectory (reasoning or prose starts a new run).
2. Each row keeps native DSH tool-row styling and interactions—click to expand native terminal, diff, search, image, or plugin cards with file links and context menus intact.
3. The left rail tracks the serial trunk, parallel branches, queued calls, live pulse, and nested subtasks.

## Limitations

- Parallel lanes are inferred from overlapping start/end timestamps; unstarted queued calls stay on the trunk as **Queued**.
- Display-only: injects no prompts and never changes how DeepSeek Harness schedules or runs tools.

## License

[SATA License 2.1](LICENSE)
