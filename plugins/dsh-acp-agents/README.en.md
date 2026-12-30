# ACP Agents

<!-- release-state-note -->

[简体中文](README.md) / English

Use external command-line agents compatible with the Agent Client Protocol (ACP) inside DeepSeek Harness. Supported CLIs found on PATH appear as `acp-` model routes while conversations remain managed by DeepSeek Harness.

## Usage

This plugin is in development. Use a built local package with workspace dependencies resolved. Run `dsh plugin --profile web add link:<absolute-package-path>`, restart DSH and reload the page. The source directory still references workspace packages.

Only configure commands you trust. External CLIs run with their own permissions and accounts. DSH can only review requests the CLI submits. A read-only session does not provide OS-level isolation for external processes.

Open the “ACP Agents” settings section to:

- inspect discovered CLIs, their paths, and versions; some missing CLIs show an install hint;
- refresh the PATH scan and version probes;
- add isolated-directory accounts for CLIs that support them, then sign in, check, or delete those accounts. Account routes look like `acp-claude@work`; switch manually in the model selector when quota or sign-in fails;
- add, edit, or remove custom ACP commands. Commands must be bare command names, absolute paths, or paths beginning with `~/`.

`customAgents` in the plugin configuration still works and is read-only in the settings page:

```json
{
  "customAgents": [
    { "id": "demo", "name": "Demo Agent", "command": "demo-acp-agent", "args": [] }
  ]
}
```

## Current limits

- The CLI uses its own filesystem, terminal, search, and task tools; Persistent chat turns omit the DeepSeek Harness system prompt. Auxiliary requests such as summaries include their task instructions. Non-duplicated capabilities such as web search, subagents, reminders, user questions, plugin tools, and configured MCP tools are exposed through a loopback MCP server named `dsh` and still use DeepSeek Harness approval and display.
- Permission requests are reviewed one at a time; “always allow” is never selected.
- Session restore uses ACP `session/load` when available. Otherwise only a bounded recent-conversation summary is attached.
- Accounts do not switch automatically when quota is exhausted.
- In PTC mode, when the only tool is `run_code`, no DeepSeek Harness tools are bridged for that step.
- OpenCode 1.19 ACP may never finish a turn after upstream stream errors such as free-tier quota exhaustion. The plugin fails the turn and discards the stuck session when this happens, but the underlying fix belongs to OpenCode.
- Some CLI MCP clients time out individual calls; a long DeepSeek Harness approval wait may therefore time out on the CLI side.
- Antigravity is not supported yet: its cwd handling, warm process behavior, and MCP schema limit need dedicated work.
