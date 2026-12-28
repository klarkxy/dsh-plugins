# New API Gateway

<!-- release-state-note -->

[简体中文](README.md) / English

Connect New API sites to DeepSeek Harness: sync balance, model catalogs, and group ratios, then tick groups to mint tokens and register native model providers dynamically.

![New API Gateway settings demo: sync balance, toggle groups, inspect price badges, and override model capabilities](docs/newapi-demo.gif)

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-newapi.svg)](https://www.npmjs.com/package/@klarkxy/dsh-newapi)

## How It Works

![Dynamic bridge from New API sites to native providers](docs/newapi-flow-en.svg)

| Group Ratios & Key Health | Model Search & Capability Overrides |
| --- | --- |
| ![Group toggles, multipliers, status badges, and key testing](docs/newapi-groups-light.png) | ![Search models, preview group prices, and override context/vision/reasoning](docs/newapi-capabilities-light.png) |

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-newapi
```

Replace `web` with your profile name and restart the profile to open **Plugins → New API Gateway → Settings**.

## Quick Start

| Step | Action |
| --- | --- |
| 1. Add site | Enter the site URL, a personal access token (`nap_...`, with Profile **View** and API keys **View / Edit / View full key**), and numeric user ID; alias and `/v1` model API origin are optional. |
| 2. Tick groups | After sync, tick the groups you want to auto-create or reuse `dsh-auto-<group>` tokens and register `<site> · <group>` providers. |
| 3. Pick models | Choose the generated provider in the composer picker (models show input/output price badges); filter models or override context, max output, vision, and reasoning per model. |
| 4. Maintain | Test group keys, inspect balance, announcements, and catalog diffs, rotate tokens (verified before replacing), or disable a site temporarily. |

## Limits

- Only models available in an enabled group with a working key and not disabled in the plugin are exposed; Responses-only models are omitted.
- Providers are registered dynamically for the plugin's active lifetime; disabling or uninstalling removes all generated providers without touching manually configured ones.
- Unticking, disabling, or removing a site clears local providers and credential references without revoking remote group tokens; remove sites on the plugin page first if you also want stored site records cleared.
- Capabilities prefer site metadata and public model catalogs with conservative fallbacks; shown balances and prices are estimates, while actual billing is authoritative in the New API console.

## License

[SATA License 2.1](LICENSE)
