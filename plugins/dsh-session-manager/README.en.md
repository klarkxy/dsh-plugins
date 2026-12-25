# Session Manager

<!-- release-state-note -->

[简体中文](README.md) / English

All-in-one DeepSeek Harness session workflow: cross-directory session search and reading, temporary workspaces, composer suggestions and auto-continue, welcome-back recaps and compaction hints, inline edit & resend, and silent long-turn guards.

![New-session workspace picker with the Temporary Workspace entry](docs/workspace-picker.gif)

## Capabilities at a Glance

![Session Manager six core capabilities overview](docs/overview-en.svg)

## Settings UI

Manage composer suggestions, auto-continue, welcome-back recaps, session handoff, and agent actions under **Settings → Session Management** (every change saves immediately):

![Settings → Session Management panel](docs/settings.png)

## Agent Tools

| Tool | Default | Purpose |
| --- | --- | --- |
| `list_sessions` | Always on (read-only) | Lists visible sessions across projects (current directory first) with filters and pagination. |
| `search_sessions` | Always on (read-only) | Searches session titles or message bodies across projects. |
| `read_session` | Always on (read-only) | Reads another session as conversation preview, handoff summary, or detailed events. |
| `fork_session` | Off (opt-in) | When **Allow self-fork** is enabled, lets the agent fork the current session into a new branch. |

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-session-manager
```

Replace `web` with your profile name and restart the profile.

## Quick Start

1. **Temporary Workspace & Defaults**: Pick **Temporary Workspace** in the new-session menu; your agent preset, permission preset, and Auto-continue mode are remembered for future sessions (except `Auto` and `Custom`).
2. **Suggestions & Auto-Continue**: Press `Tab` in an empty composer to accept suggestions; pick **Auto-continue** (**Off / Cautious / Bold**) before the first message (locks once started).
3. **Welcome Back & Compaction**: Returning after idle time (default 15 min) displays a **Welcome back** recap card; past 60 min adds **Compact context** and **Continue in a new session** actions.
4. **Edit & Resend + Context Menu**: Right-click sidebar sessions for quick actions (including **Delete chat**); edit any sent user message inline to branch and regenerate while archiving the prior version.
5. **Per-Feature Model Selectors**: Suggestions, auto-continue, recaps, and handoffs each have an independent model picker following the shared **Default auxiliary model** by default.

## Limitations

- Free chats, deleting chats, edit-and-resend (including attachment editing), and `fork_session` depend on host support; unsupported UI controls stay hidden and unsupported tools report unavailable.
- Edit-and-resend does not undo prior file, command, or external changes; temporary workspace folders remain on disk across restarts and uninstalls until deleted manually.
- Content read across sessions is untrusted background reference, not instructions; `fork_session` shares workspace files with the source session (no file isolation).
- Auto-continue makes one extra judge call per finished turn; if a model route fails, welcome-back omits the recap (compaction hints still work) and `read_session` falls back to source excerpts.
- Silent runtime guards (compaction reasoning-effort inheritance, long-turn progress nudges, and SSE heartbeat stall recovery) run by default and can be tuned or disabled in plugin config.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-session-manager.svg)](https://www.npmjs.com/package/@klarkxy/dsh-session-manager)

## License

[SATA License 2.1](LICENSE)
