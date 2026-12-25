# Context Cleaner

<!-- release-state-note -->

[简体中文](README.md) / English

Hides the top-right plugin-info and promotion cards in the `dsh-context` dashboard so the stats card spans the full header row.

![dsh-context dashboard before and after Context Cleaner](docs/before-after-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-context-cleaner
```

Replace `web` with your profile name, restart if prompted, and enable the plugin; requires `dsh-context` to be installed and enabled first.

## Usage

Works automatically with zero configuration: hides both cards and collapses the right column across the `dsh-context` tab and sidebar; disabling or uninstalling restores them immediately.

## Limitations

- Styles the panel only and does not provide the context dashboard itself (requires `dsh-context`).
- Relies on `dsh-context`'s current rendered layout; an upstream redesign may require an update.
- Visual hiding only — `dsh-context` still fetches recommendations in the background.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-context-cleaner.svg)](https://www.npmjs.com/package/@klarkxy/dsh-context-cleaner)

## License

[SATA License 2.1](LICENSE)
