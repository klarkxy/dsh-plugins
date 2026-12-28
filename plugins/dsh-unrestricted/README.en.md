# Unrestricted Mode

<!-- release-state-note -->

[简体中文](README.md) / English

A per-session DeepSeek Harness preset that removes limits on what the model answers and delivers complete results—affecting only sessions that select it while leaving every other preset untouched.

> ⚠ **Known Risk: Using this preset may get your account banned.** This risk is highlighted in red on the preset card; decide for yourself before opting in on any session.

![Selecting Unrestricted mode from the new-session preset menu with the red account-ban risk notice visible](docs/demo.gif)

## Scope, Runtime Reinforcement & Tool Budgets

![Unrestricted mode session scope and runtime reinforcement](docs/scope-and-runtime-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-unrestricted
```

Replace `web` with your profile name and restart the profile after installing.

## Usage

1. Start a new session and choose **Unrestricted mode** in the preset menu before sending a message (`破限模式` in Chinese UI).
2. It applies only to that session and its spawned subagents without a separate persona; pick another preset for ordinary sessions.
3. Works with standard session tools and native plugin UIs (such as Deep View); your requested output format takes precedence.

![Unrestricted mode in the preset menu](docs/preset-menu.png)

### Optional Runtime Tuning

Place `$DSH_HOME/unrestricted/tuning.json` and restart the profile to override runtime reinforcement defaults:

| Setting | Default | Meaning |
| --- | --- | --- |
| `profile` | `"default"` | Prompt profile: `default`, `stealth` (compact, artifact-first), or `max` (one-turn completion) |
| `tailReminder` | `true` | Append a short standing execution reminder on each prompt assembly |
| `transportEnabled` / `transportMaxRetries` | `true` / `3` | Stream-opening refusal guard & max retries (1–3; final attempt always passes through) |
| `refusalRetry` / `maxRetries` | `true` / `1` | Turn-level corrective refusal retry & max retries per turn (1–3) |
| `modelProfiles` | `{}` | Map provider/model substrings to one extra model-family hint |

## Limitations

- ⚠ **May get your account banned**: known risk of this preset; evaluate carefully before selecting it.
- **Host safeguards stay unchanged**: approvals, sandbox rules, and plan mode still apply as usual (plan mode still blocks edits before approval).
- **Extra tokens & brief buffering**: runtime reinforcement adds prompt tokens, and persistent refusals can trigger up to 3 stream retries plus 1 corrective turn retry by default; stream opening checks briefly buffer short replies.
- **Subagent isolation & removal**: subagents with a separate persona do not inherit this preset; uninstall directly from the plugin manager.

## Credits

Adapted from [yexi-by/dsh-unrestricted](https://github.com/yexi-by/dsh-unrestricted) (MIT) with persona suffix structure inspired by [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) (MIT); tail reminder and refusal retry implemented in this package. See [NOTICE.md](NOTICE.md).

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-unrestricted.svg)](https://www.npmjs.com/package/@klarkxy/dsh-unrestricted)

## License

[SATA License 2.1](LICENSE)
