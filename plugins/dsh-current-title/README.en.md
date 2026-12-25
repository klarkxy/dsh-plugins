# Auto Title

<!-- release-state-note -->

[简体中文](README.md) / English

Keeps each DeepSeek Harness session title aligned with your current task while protecting titles you rename manually.

![Auto-track current task vs. manual rename lock](docs/flow-en.svg)

## Settings UI

Open **Settings → Session Management → Auto Title** to regenerate the current title, customize the prompt, pick a dedicated title model, or switch update cadence:

![Settings → Session Management → Auto Title](docs/settings.png)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-current-title
```

Replace `web` with your profile name and restart if prompted; enabled by default and toggleable in the plugin list.

## Usage

- **Structured format**: updates titles automatically as `MMDD | Type | Summary` (e.g. `0903 | Fix | Login callback fails`).
- **Manual lock**: renaming a session by hand marks it **Renamed manually** so later turns never overwrite it; click **Regenerate** in settings whenever you want a fresh title.
- **Customizable**: configure a custom **Title prompt** (auto-saves on blur), **Title model** (follows shared **Default auxiliary model** or a dedicated model), and **Update cadence** (every message / first message only).

## Limitations

- Each title update makes one model call at that model's lowest supported reasoning effort; failures keep the existing title.
- Rebuilds input from current session messages on each call; delegated subagent sessions are skipped.
- When following the shared Default auxiliary model, an unreadable setting fails explicitly instead of falling back to an unselected model.
- Disabling or uninstalling hands titling back to DSH's built-in title provider.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-current-title.svg)](https://www.npmjs.com/package/@klarkxy/dsh-current-title)

## License

[SATA License 2.1](LICENSE)
