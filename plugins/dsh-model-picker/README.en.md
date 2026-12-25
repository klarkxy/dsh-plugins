# Model Picker

<!-- release-state-note -->

[简体中文](README.md) / English

Adds a periodic-table style card grid and searchable list to DeepSeek Harness so you can pick a model, provider, and reasoning effort in one click — reusable by other plugins too.

![Model Picker interactive demo: periodic card grid, reasoning effort cells, merged provider switching, live typing filter, and right-click actions](docs/model-picker-demo.gif)

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-picker.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-picker)

## Visual Tour

| Dark Theme Card Grid | Merged Provider Switching | Right-Click Card Actions |
| --- | --- | --- |
| ![Periodic-table model cards and effort cells in dark mode](docs/model-picker-cards-dark.png) | ![Same model served by multiple providers merged into one card with top-right switcher](docs/model-picker-provider-switch.png) | ![Context menu for favorite, reorder, rename, copy ID, and hide](docs/model-picker-context-menu.png) |

## Key Interactions

| Action | Behavior |
| --- | --- |
| **Pick model / effort** | Click the card body for the model only, or a bottom effort cell (`L / M / H / xH`) for both at once; click again to clear. |
| **Type to filter** | Start typing anywhere in the panel to match names, aliases, or providers (`gpt5` → `GPT-5`); Enter selects, Escape clears then closes. |
| **Switch providers** | Models served by multiple providers merge into one card; switch via the top-right button while keeping effort when supported. |
| **Customize layout** | Double-click a short name to rename, drag edges to insert or center to swap, resize with the width slider, or right-click to favorite (★) / hide. |
| **Shared picker** | Other plugins automatically reuse this picker when installed and fall back cleanly when absent. |

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-model-picker
```

Replace `web` with your profile name and restart; open **Model cards** from the composer model menu (or click the model button directly). No configuration needed.

## Limits

- Only extends the composer model chooser and shared picker; **Settings → Models** stays unchanged.
- View mode, card width, order, favorites, hidden models, custom short names, and preferred providers are stored per browser and do not sync across devices.
- Subagent sessions do not offer model selection, matching native host behavior.
- Takes precedence if `reasoning-slider` is also installed; disabling or uninstalling restores the previous chooser.

## License

[SATA License 2.1](LICENSE)
