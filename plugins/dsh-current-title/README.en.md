# Auto Title

<!-- release-state-note -->

[简体中文](README.md) / English

Keeps each DeepSeek Harness session title aligned with the task you are working on, while leaving titles you rename by hand untouched.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-current-title.svg)](https://www.npmjs.com/package/@klarkxy/dsh-current-title)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-current-title
```

Replace `web` with your profile name and restart the profile if DSH prompts you. Auto Title is enabled after installation and can be turned off in the plugin list.

## Usage

Session titles update automatically as your task evolves, defaulting to `MMDD | Type | Summary`:

```text
0903 | Fix | Login callback fails
```

Expand **Settings → Session Management → Auto Title** to adjust:

- **Update timing**: choose **Every message** or **First message only**. Titles you rename by hand are never overwritten.
- **Title prompt**: view and edit the full built-in prompt directly—your edits control the actual title output format (for example removing dates/types or adding custom prefixes). `{{date}}` expands to today's `MMDD` date at generation time. Click **Reset to default** whenever you want to restore the built-in prompt.
- **Regenerate active session**: when a session is open, a compact footer row displays its current title (marking manual renames as **Renamed manually**) alongside a **Regenerate** button.

Title generation uses the active conversation model directly—no separate title model configuration is needed.

## Limitations

- Each title generation makes one call on the active conversation model using its lowest supported reasoning effort; if generation fails, the existing title is kept.
- Output keeps the first non-empty line, strips surrounding code fences and outer quotes, and caps titles at 80 UTF-8 bytes.
- Every call rebuilds input from the session's recent human messages and never feeds earlier title outputs back in; delegated subagent sessions are skipped and keep the host fallback title.
- Cancellation and timeouts wait for the underlying model call to stop; a provider that ignores cancellation can delay completion.
- Turning off or uninstalling the plugin hands titling back to DSH's built-in title provider.

## License

[SATA License 2.1](LICENSE)
