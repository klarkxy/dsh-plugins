# DSH Docs

<!-- release-state-note -->

[简体中文](README.md) / English

Browse the official DeepSeek Harness developer docs directly inside DSH; in Creator mode the agent also gets two read-only tools to search docs and inspect candidate plugins before installing.

![Browse official DSH docs and switch language in-app](docs/demo-en.gif)

## Capabilities

### 1. In-App Official Docs Browser

Open **Plugins → DSH Docs** to read the [official DeepSeek Harness documentation](https://deepseek-harness.github.io/deepseek-harness/) without leaving DSH, with one-click **中文 / English** switching, a home reload button, and an external browser link.

| English UI | Chinese UI |
| --- | --- |
| ![DSH Docs in English](docs/docs-en.png) | ![DSH Docs in Chinese](docs/docs-zh.png) |

### 2. Creator Mode Read-Only Tools

Registered **only in Creator mode**, guiding the agent to verify official APIs and runtime contracts (alongside `cordis_inspect_list`) before writing or installing plugins:

![Creator mode read-only toolchain](docs/creator-tools-en.svg)

| Tool | Purpose |
| --- | --- |
| `dsh_docs` | Search the official docs index by title, category, or path (`search`), and fetch paginated doc sections by ID (`fetch`). |
| `dsh_plugins` | Search candidate plugins across the klarkxy catalog, npm, or GitHub (`search`), inspect exact npm versions and metadata (`fetch_npm`), or inspect a GitHub repo and pin a ref to an exact commit spec (`fetch_github`). |

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-dev-index
```

Replace `web` with your profile name and restart the profile to open **DSH Docs** from the Plugins page.

When installing from GitHub (`dsh plugin --profile web add "github:klarkxy/dsh-plugins#path:/plugins/dsh-dev-index"`), allow its build script in `$DSH_HOME/profiles/web/pnpm-workspace.yaml` first:

```yaml
allowBuilds:
  '@klarkxy/dsh-dev-index': true
```

## Limitations

- Both tools are Creator-mode only and strictly read-only; installing and removing plugins stays in the DSH plugin manager.
- The docs site tracks the latest DSH release and may differ from your local DSH version.
- npm and GitHub metadata reflect declared package details, not runtime compatibility proof—check host and dependency requirements before installing.
- GitHub queries reuse your local signed-in `gh` CLI when available (falling back to rate-limited anonymous API calls) and store zero credentials; manifest code search (`github-code`) requires a signed-in `gh` CLI.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-dev-index.svg)](https://www.npmjs.com/package/@klarkxy/dsh-dev-index)

## License

[SATA License 2.1](LICENSE)
