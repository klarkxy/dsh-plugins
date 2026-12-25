# @klarkxy/dsh-model-route

<!-- release-state-note -->

[简体中文](README.md) / English

Shared model-route contract and picker library for DeepSeek Harness plugins, unifying provider, model, and reasoning-effort settings with a consistent selection menu.

![@klarkxy/dsh-model-route unified contract](docs/architecture-en.svg)

## What It Provides

- **Unified Route Declaration**: Supports both Zod and Schemastery for provider, model, and reasoning-effort fields, with empty routes automatically following the host default model.
- **Consistent Model Picker Menu**: Delivers provider-grouped lists, subsequence search, full keyboard navigation, and an optional reasoning-effort slider matching DSH's composer picker—upgrading seamlessly with `@klarkxy/dsh-model-picker`.
- **Resilient Catalog Feedback**: Shares model catalog state with clear loading, error, and one-click retry states while keeping saved selections intact.

![Shared picker menu interactions and status states](docs/picker-states-en.svg)

## Install

Installed **automatically** by dependent plugins—no manual installation is required. Plugin developers should inspect the source code and type declarations directly.

## Notes

- Acts purely as a shared contract and UI library with no standalone plugin settings page.
- Available models and reasoning-effort options reflect the providers configured in your DSH host.
- Third-party attribution for reused code is documented in [NOTICE.md](NOTICE.md).

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-route.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-route)

## License

[SATA License 2.1](LICENSE) (third-party notices in [NOTICE.md](NOTICE.md))
