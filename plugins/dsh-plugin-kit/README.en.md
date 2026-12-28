# @klarkxy/dsh-plugin-kit

<!-- release-state-note -->

[简体中文](README.md) / English

Shared runtime and UI foundation for klarkxy's DeepSeek Harness plugins, providing plugin-page settings, host-native styling, and diagnostic logging.

![@klarkxy/dsh-plugin-kit shared architecture](docs/architecture-en.svg)

## What It Provides

- **Plugin-Page Settings**: Every plugin's settings live in the Settings tab of its own Plugins page, never in the host's Settings list; an entry renders only on its own plugin page, with zero cross-plugin dependencies.
- **Native UI & Optional Model Picker**: Follows host theme tokens across light and dark modes, and upgrades model selection automatically when `@klarkxy/dsh-model-picker` is installed.
- **Runtime Building Blocks**: Supplies rotating diagnostic logs, compatible storage and host communication helpers, and subagent session detection so global hooks stay scoped to human sessions.

![Plugin-page settings and standalone mounting](docs/shared-settings-en.svg)

## Install

Installed **automatically** by dependent plugins—no manual installation is required. Plugin developers should inspect the source code and type declarations directly.

## Notes

- Acts strictly as a shared support library and adds no standalone feature UI on its own.
- Global session hooks exclude background subagent sessions by default unless a plugin explicitly opts in.
- Plugin-page settings require DSH 0.4 or newer; user-facing features and settings live in each dependent plugin's documentation.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-plugin-kit.svg)](https://www.npmjs.com/package/@klarkxy/dsh-plugin-kit)

## License

[SATA License 2.1](LICENSE)
