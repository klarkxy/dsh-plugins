# Git Commit

<!-- release-state-note -->

[简体中文](README.md) / English

Commit all uncommitted workspace changes directly from the conversation header—with a model grouping changes logically and writing commit messages locally.

![Git Commit workflow diagram](docs/workflow-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-git-commit
```

Replace `web` with your profile name and restart the profile if DSH asks.

## Usage

1. In a conversation whose workspace is inside a Git repository, click **Commit** in the top-right header.
2. Check the branch, changed file count, and planning model, then click **Commit all workspace changes** and confirm.
3. The panel lists every local commit created and the files included in each group.

| Option | Behavior |
| --- | --- |
| **Commit planning model** | Saved as default once picked; leaving it empty falls back to **Default auxiliary model** → current session model → host default; upgrades automatically with the optional **Model Picker** plugin |
| **Shared default auxiliary model** | Configure once under **Settings → Session Management** for every plugin that follows it; click **Retry** if catalog loading fails without losing your saved choice |
| **Commit even without a model plan** | Off by default (failed plans cancel cleanly and leave the repo untouched); when enabled, falls back to a single commit with a plugin-generated message |

![Shared default auxiliary model under Settings → Session Management](docs/settings.png)

## Limitations

- Available only while the session is idle with uncommitted changes; changing directories or branches mid-run stops the operation.
- Includes all uncommitted workspace changes (staged, unstaged, and untracked files) and creates local commits only—pushing stays manual.
- Every run plans freshly from live diffs using the selected model's normal output limits; if the shared default auxiliary model cannot be read, the run fails rather than guessing.
- If a run stops partway, completed commits remain intact and remaining or uncertain groups are listed for manual follow-up.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-git-commit.svg)](https://www.npmjs.com/package/@klarkxy/dsh-git-commit)

## License

[SATA License 2.1](LICENSE)
