# Quick Review

<!-- release-state-note -->

[简体中文](README.md) / English

Launch a read-only review of this session's changes in one click—streamed live in a right-sidebar tab with its first-turn verdict sent back to the main chat automatically.

![Header Review popover to live read-only review tab and automatic verdict delivery](docs/demo.gif)

## How It Works

![One-click read-only review loop](docs/flow-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-quick-review
```

Replace `web` with your profile name and restart the profile when DSH prompts you.

## Usage

1. Open a conversation with file changes and click **Review** in the header.
2. Pick a review model (last choice remembered; leave empty for the host default), optionally add a **Focus**, and click **Start review**.
3. Watch the review stream live in the right-sidebar tab; its first-turn verdict is sent back to the main session automatically.
4. After chatting further with the reviewer, click **Send to main again** to relay the newest reply.

## Limitations

- Scoped to this session's own changes; after a host restart or without recorded changes, falls back to all uncommitted workspace changes (shown clearly in the popover).
- Pinned to the host's built-in read-only permission preset; refuses to start if missing rather than launching a writable reviewer.
- The chosen review model applies only to the review session and never alters your global default model.
- First-turn verdict auto-relays once; aborted, failed, or empty turns send nothing, and blank or subagent sessions hide the entry.
- **Send to main again** is available during the current host run only and does not survive a restart.

## License

[SATA License 2.1](LICENSE)
