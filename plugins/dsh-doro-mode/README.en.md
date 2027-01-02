# Doro mode

<!-- release-state-note -->

[简体中文](README.md) / English

Adds a standalone **Doro mode** preset to DeepSeek Harness on par with **PTC mode**, powered by the persistent JavaScript window runtime from [doro](https://github.com/klarkxy/doro) (`doro mode` only, without TUI).

## Highlights

- **On par with PTC mode**: Appears directly in the new-session and composer mode pickers with the same full tool roster as official PTC mode, affecting only sessions that select it.
- **All official tools & installed plugins inside the window**: Every DSH official tool (filesystem, search, shell, background jobs, web search, image reading, subagents, plan mode, todos, schedules, skills, user questions, etc.) plus every installed third-party plugin and DSH MCP server is bridged via `require("mcp/dsh")` through the native DSH execution pipeline (preserving approvals, guards, OS sandboxing, nested tool cards, and image attachments).
- **Zero-catalog system prompt & progressive discovery**: The system prompt carries only concise `doro mode` guidance without dumping tool names or schemas; the model discovers tools on demand inside the window via `help()`, `help.search()`, and `require("mcp/dsh").tools()`.
- **Persistent windows, cold archives & soft interrupts**: Each DSH session binds to a stable named window by default so variables and numbered results (`_` / `_n`) persist across turns; idle or restarted sessions resume safely via disk archives and two-beat wake-up (`session_archived`); timeouts and cancellations trigger VM-level soft interrupts that preserve existing variables.
- **Optional `doro` built-in presets & verified binary installer**: Defaults to zero built-in IO modules (`none`) for full DSH sandbox alignment, with optional `readonly` or `coding` presets in **Plugins → Doro mode → Settings**, alongside local detection, manual path override, and one-click GitHub Releases installation verified against `SHA256SUMS.txt`.

## Installation

```sh
dsh plugin --profile web add @klarkxy/dsh-doro-mode
```

Replace `web` with your profile name and restart the profile.

## Usage

1. Open **Plugins → Doro mode → Settings** to verify local `doro` detection, install the latest release from GitHub with SHA-256 verification, or set an explicit binary path.
2. Start a new session and choose **Doro mode** from the mode picker before sending a message.
3. The model works through a single `run_code` tool in the persistent JS window, using `help()`, `help.search()`, and `require("mcp/dsh")` to discover and call all DSH official tools and installed plugins on demand.

## Limitations

- Integrates `doro mode` runtime capabilities only and does not include `doro`'s standalone TUI.
- `doro` runs on goja (JavaScript + CommonJS `require()`), not TypeScript or native Node.js addons.
- With the default `preset: none`, all file and shell operations flow through DSH native tools and sandboxing; if you explicitly enable `doro`'s `readonly` or `coding` preset in plugin settings, its native `fs` and `$` operations bypass DSH approvals and OS sandboxing, and `--confine-workdir` only applies when workspace confinement is set to `always` or when set to `auto` outside `danger-full-access` (choosing `never` or running under `danger-full-access` disables directory confinement).

## License

[SATA License 2.1](LICENSE)
