# Tool trajectory

<!-- release-state-note -->

[简体中文](README.md) / English

Draws each contiguous run of tool calls in the conversation as one Git-style trajectory while preserving DeepSeek Harness's native tool rows and expanded cards (terminals, diffs, search results, images, and plugin toolviews) beside the left-hand rail. Calls in the same step whose times overlap bend onto side lanes with a `Parallel ×N` badge, then merge back when they finish. A subtask has a double ring, and calls inside it can branch again.

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-tool-graph
```

Replace `web` with your profile name, then restart that profile or reload the page.

## Use

Once the plugin is enabled, adjacent top-level tool calls merge into one trajectory. A reasoning row or anything else between them ends that trajectory, and the next run starts a new one.

Each row reuses DeepSeek Harness's native tool row and expandable card: click to open or close native terminals, diffs, search results, images, or plugin views with file links and context menus intact. If a host does not expose the native slot entries, the plugin falls back cleanly to its built-in detail rows.

## Limits

- **Parallelism is inferred from time.** The host stores start and finish times, not a batch id, so overlapping started calls in the same step are drawn as parallel. Queued calls waiting for dispatch stay on the trunk as queued.
- **It does not change tool execution.** The plugin only renders the trajectory; it does not inject prompts or alter how DeepSeek Harness schedules calls.
