# Tool trajectory

<!-- release-state-note -->

[简体中文](README.md) / English

Draws each contiguous run of tool calls in the conversation as one Git-style trajectory. Calls in the same step whose times overlap bend onto side lanes with a `Parallel ×N` badge, then merge back when they finish. A subtask has a double ring, and calls inside it can branch again. Open a row for readable details: commands and output, edit diffs, search parameters, file content, or a subtask prompt.

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-tool-graph
```

Replace `web` with your profile name, then restart that profile or reload the page.

## Use

Once the plugin is enabled, the conversation's tool-call tree is this trajectory. Adjacent top-level tool calls form one graph. A reasoning row or anything else between them ends that graph, and the next run starts a new one.

A row shows an action, a summary, and, when they apply, change counts, a parallel badge, or a running/queued/failed state. The summary prefers a title or description already recorded on the call. Without one, it shows the path, command, search pattern, query, or URL according to the tool. Paths under the working directory are shown relative to it.

Click a row to open its details and click again to close them. Long output first shows 12 lines and can be expanded.

## Limits

- **The original tool cards are not kept.** Terminals and the views other plugins draw inside a tool card do not appear on this trajectory; edit diffs are drawn by this plugin from the recorded arguments.
- **Parallelism is inferred from time.** The host stores start and finish times, not a batch id, so overlapping started calls in the same step are drawn as parallel. Queued calls waiting for dispatch stay on the trunk as queued.
- **It does not change tool execution.** The plugin only renders the trajectory; it does not inject prompts or alter how DeepSeek Harness schedules calls.
