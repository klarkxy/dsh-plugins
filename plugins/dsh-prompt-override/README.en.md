# Prompt Override

<!-- release-state-note -->

[简体中文](README.md) / English

Adds an engineering working contract to DSH's native system prompt, upgrades built-in tool guidance, and trims irrelevant DSH self-dev notes—without touching tools, permissions, or the sandbox.

![Native prompt vs Prompt Override comparison](docs/before-after-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-prompt-override
```

Replace `web` with your profile name and restart; once installed, it applies automatically to every session and subagent.

## Capabilities & Precedence

![Precedence and per-section overrides](docs/pipeline-en.svg)

| Enhancement | Effect |
| --- | --- |
| Working contract | Inserts an engineering contract after the identity (understand first, minimal changes, verify, confirm risky actions, parallel calls, concise replies in the user's language) |
| Built-in tool guidance | Rewrites `read` / `write` / `edit` / `glob` / `grep` for precision; appends shell discipline to `bash` / `pwsh` |
| Smart dev-notes pruning | Automatically drops per-turn DSH self-development notes on ordinary projects while keeping them for DSH-customizing presets such as `cordis` |

### Optional Local Overrides

Place an `overrides.json` file under `$DSH_HOME/prompt-override/` and restart the profile to toggle defaults or replace individual sections:

| Field | Default | Meaning |
| --- | --- | --- |
| `core` / `tools` | `true` | Insert the working contract / rewrite built-in tool guidance |
| `devContext` | `"auto"` | DSH dev notes policy: `auto`, `keep`, or `drop` |
| `coreText` | — | Custom working contract text (empty string disables it) |
| `sections` | `{}` | Replace any prompt section by name, or set `null` to remove it |

```json
{
  "devContext": "keep",
  "sections": { "tool:edit": "Read a file before editing it. Keep edits small." }
}
```

## Limitations

- Rewrites only the system prompt; native tool schemas and prompt text from other plugins stay untouched.
- Host plan mode, permission approvals, and the `minimal` preset (host-locked complete prompt) always take precedence.
- Built-in replacement text is English, while instructing the model to reply in the user's language.
- Matches sections by name so future host renames fall back safely to native text; a corrupted config file fails load rather than silently falling back to defaults.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-prompt-override.svg)](https://www.npmjs.com/package/@klarkxy/dsh-prompt-override)

## License

[SATA License 2.1](LICENSE)
