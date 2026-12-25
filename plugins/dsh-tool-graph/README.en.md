# Tool trajectory

<!-- release-state-note -->

[简体中文](README.md) / English

Draws each contiguous run of tool calls in the conversation as one Git-style trajectory while keeping DeepSeek Harness's native tool rows and expanded cards (terminals, diffs, search results, file previews, and other plugins' tool views). Calls in the same step whose times overlap bend onto side lanes with a `Parallel ×N` badge, then merge back when they finish. A subtask has a double ring, and calls inside it can branch again.

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-tool-graph
```

Replace `web` with your profile name, then restart that profile or reload the page.

## Use

Once the plugin is enabled, adjacent top-level tool calls form one trajectory. A reasoning row or anything else between them ends that trajectory, and the next run starts a new one.

Each row keeps DeepSeek Harness's native tool row styling and interactions—click to expand native terminal, diff, search, image, or plugin cards, with file links and context menus intact—while the left rail shows the serial trunk, parallel branches, queued calls, live pulse, and nested subtasks.

## Limits

- **Parallelism is inferred from time.** The host stores start and finish times, not a batch id, so overlapping started calls in the same step are drawn as parallel. Queued calls waiting for dispatch stay on the trunk.
- **It does not change tool execution.** The plugin only renders the trajectory; it does not inject prompts or alter how DeepSeek Harness schedules calls.
