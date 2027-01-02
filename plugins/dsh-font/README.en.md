# Font

<!-- release-state-note -->

[简体中文](README.md) / English

Customize interface, conversation, code, and terminal fonts and font sizes in the DeepSeek Harness Web GUI with live preview.

![Plugins → Font → Settings: switching font presets, stepping sizes, and resetting live](docs/demo.gif)

## Showcase

| Settings panel (Plugins → Font → Settings) | Custom conversation font in chat |
| --- | --- |
| ![Settings → Font panel with four font pickers, three size steppers, and system font loader](docs/settings.png) | ![A conversation shown in a custom conversation font](docs/preview.png) |

## Controls

| Control | Scope | Notes |
| --- | --- | --- |
| **Interface font** | Entire GUI (and conversation when following) | Presets, installed system fonts, or custom `font-family` stack |
| **Conversation font & Font size** | Messages and composer | Set a dedicated reading face; stays synced with `Ctrl/⌘±` |
| **Code font & Code font size** | Code blocks, inline code, and tool output | Independent from interface and terminal |
| **Terminal font & Terminal font size** | Sidebar terminal | Independent from code font |

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-font.svg)](https://www.npmjs.com/package/@klarkxy/dsh-font)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-font
```

Replace `web` with your profile name, then restart the profile or reload the page.

## Usage

1. Open **Plugins → Font → Settings** (the native **Font size** row in **Settings → General** hides while active and returns when disabled).
2. Choose presets, click **Load system fonts**, or pick **Custom…** to enter a font stack, and step sizes on the right.
3. Select **Default** for any single font, or use **Reset fonts** / **Reset font sizes** independently.

## Limitations

- **Load system fonts** requires a Chromium-based browser and permission; per-user installed fonts may be omitted and can be typed under **Custom…**.
- Interface, code, and terminal fonts plus all sizes sync with DSH settings; conversation font is saved per browser.
- No font files are bundled; each machine must have the chosen fonts installed.

## License

[SATA License 2.1](LICENSE)
