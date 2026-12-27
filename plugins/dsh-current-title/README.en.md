# Auto Title

<!-- release-state-note -->

[简体中文](README.md) / English

Keeps each DeepSeek Harness session title aligned with your current task while protecting titles you rename manually.

![Auto-track current task vs. manual rename lock](docs/flow-en.svg)

## Settings UI

Open **Settings → Session Management → Auto Title** to switch update timing, edit the full built-in prompt (with reset to default), or regenerate the active session's title; model and reasoning effort are managed natively under **Settings → Models → Default auxiliary model** and **Plugins → Auto Title → Settings**:

![Settings → Session Management → Auto Title](docs/settings.png)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-current-title
```

Replace `web` with your profile name and restart if prompted; enabled by default and toggleable in the plugin list.

## Usage

- **Default format**: updates titles automatically as `MMDD | Type | Summary` (e.g. `0903 | Fix | Login callback fails`). By default it follows DSH's **Default auxiliary model** (picking fast candidates automatically or falling back to the active conversation model), and can be overridden per plugin under **Plugins → Auto Title → Settings**.
- **Update timing**: choose **Every message** or **First message only**; renaming a session by hand marks it **Renamed manually** so later turns never overwrite it.
- **Editable prompt**: view and edit the full built-in prompt directly—your edits control the actual title output format (e.g. removing dates/types or adding custom prefixes). `{{date}}` expands to today's `MMDD` date at generation time, and **Reset to default** restores the built-in prompt anytime.
- **Regenerate active session**: when a session is open, a compact footer row displays its current title alongside a **Regenerate** button.

## Limitations

- Each title update makes one call on the resolved model (defaulting to its lowest supported reasoning effort unless overridden in plugin settings); failures keep the existing title.
- Output keeps the first non-empty line, strips surrounding code fences and outer quotes, and caps titles at 80 UTF-8 bytes.
- Rebuilds input from recent human messages on each call; delegated subagent sessions are skipped and keep the host fallback title.
- Cancellation and timeouts wait for the underlying model call to stop; disabling or uninstalling hands titling back to DSH's built-in title provider.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-current-title.svg)](https://www.npmjs.com/package/@klarkxy/dsh-current-title)

## License

[SATA License 2.1](LICENSE)
