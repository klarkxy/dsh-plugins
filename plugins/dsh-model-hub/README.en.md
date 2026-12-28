# Subagents

<!-- release-state-note -->

[简体中文](README.md) / English

Configure allowed models, reasoning effort, and task tendencies for new DeepSeek Harness subagents, and inspect each subagent's actual last-used route in the read-only header popup.

![Subagents settings demo: add models, pick reasoning effort, enter task tendencies, and enable subagent model selection](docs/model-hub-settings.gif)

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-hub.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-hub)

## How It Works

![Subagent allowlist configuration, main-agent delegation, and read-only header route readout](docs/model-hub-flow-en.svg)

| Settings (Light) | Settings (Dark) |
| --- | --- |
| ![Settings → Subagents configured in light theme](docs/model-hub-settings-light.png) | ![Settings → Subagents configured in dark theme](docs/model-hub-settings-dark.png) |

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-model-hub
```

Replace `web` with your profile name and restart the profile to open **Plugins → Subagents → Settings**.

## Key Capabilities

| Area | Behavior |
| --- | --- |
| **Allowlist & effort** | Add, replace, or remove allowed models, pick reasoning effort per route, and enter optional task tendencies (auto-saved on blur); add at least one model before enabling selection. |
| **Parallelism guidance** | When enabled with a high-effort or slow model, guides the main agent to split work into fewer parallel tracks. |
| **Optional picker upgrade** | Upgrades model menus automatically when **Model Picker** (`@klarkxy/dsh-model-picker`) is also installed; built-in menus keep working standalone. |
| **Read-only route popup** | Open the subagent count or breadcrumb switcher in a session header to view each child's last-used model and reasoning effort. |

## Limits

- Allowlist edits apply only to new conversations; reasoning effort preferences apply to new subagents without changing running ones.
- Explicit model selection requires host delegation tools that support specifying a subagent model; omitting a model inherits the parent model.
- The header popup shows routes only for subagents that have sent a model request; external or idle children have no route to show.
- Options come from the host catalog (click **Retry** on load failure); edits made elsewhere sync automatically, and conflicting edits prompt you to refresh first.

## License

[SATA License 2.1](LICENSE)

The parallelism guidance for slow or high-effort subagent routes follows [google-gemini/demolab](https://github.com/google-gemini/demolab) (Apache-2.0); see [NOTICE.md](NOTICE.md).
