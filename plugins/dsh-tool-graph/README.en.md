# Tool trajectory

<!-- release-state-note -->

[简体中文](README.md) / English

Render contiguous tool calls in conversation as a Git-style trajectory with coloured parallel lanes, double-ring subtasks, and click-to-expand diffs and command output.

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
| **Diamond + `+N −M`** | File edits and patches with line counts; click to inspect red/green diffs |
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
2. Each row shows an action verb, title or workspace-relative summary, diff counts, parallel badge, and live status.
3. Click any row to toggle details (commands and output, edit diffs, search chips, file contents, or subtask prompts); long output clamps to 12 lines with an expand toggle.

## Limitations

- Native tool cards are replaced; embedded terminals and custom tool views from other plugins do not appear on the trajectory (edit diffs are rendered directly).
- Parallel lanes are inferred from overlapping start/end timestamps; unstarted queued calls stay on the trunk as **Queued**.
- Display-only: injects no prompts and never changes how DeepSeek Harness schedules or runs tools.

## License

[SATA License 2.1](LICENSE)
