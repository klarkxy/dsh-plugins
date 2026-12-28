# Zhihu

<!-- release-state-note -->

[简体中文](README.md) / English

Use Zhihu as a research source and draft assistant in DeepSeek Harness: three-tier tool scopes, Zhihu & web search, hot list, Zhida answers, knowledge bases, budgeted study reports, and draft validation with image uploads.

![Zhihu settings demo: live 3-tier tool scope switching (Search/Research/All), publisher credentials, and Usage/Test tabs](docs/zhihu-settings.gif)

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-zhihu.svg)](https://www.npmjs.com/package/@klarkxy/dsh-zhihu)

## Scopes & Workflow

![Zhihu 3-tier tool scopes, budgeted evidence-to-report pipeline, and free-quota protection](docs/zhihu-overview-en.svg)

| Plugins page, Settings tab (Dark · All Scope) | Usage & Free-Quota Shield |
| --- | --- |
| ![Dark theme Settings tab: Access Secret, 3-tier tool scope, and publisher credentials](docs/zhihu-settings-dark.png) | ![Usage tab: free-quota call protection and local call counters](docs/zhihu-usage.png) |

## Tool Scopes at a Glance

Switch model-visible tools live in **Plugins → Zhihu → Settings**, on the **Credentials** tab (defaults to **Search**):

| Scope | Model Capabilities |
| --- | --- |
| **Search** (default) | `zhihu_research`: Zhihu search (vote/comment/time filters), web search (host/time filters), hot list, Zhida direct answers |
| **Research** | Everything above + `zhihu_study` (budgeted `deep` / `observation` / `briefing` evidence) + `zhihu_study_report` (`report.html / .md / .json`) + 3 skill routes |
| **All** | Everything above + knowledge-base search & upload + `zhihu_account` (question discovery, answer summaries, posts & creator analytics, quota) + `zhihu_sync` (article/question/pin drafts & image uploads) |

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-zhihu
```

Replace `web` with your profile name and restart (always use the full `@klarkxy/dsh-zhihu` package name). Follow the 3-step guide in **Plugins → Zhihu → Settings** to set your `Access Secret`; for drafts/images, add credentials from the [Zhihu publishing assistant](https://www.zhihu.com/playground/zhihu-publisher) (pasting the full authorization block auto-extracts both fields).

## Limits

- **Free-quota shield by default**: paid calls stay off (`allowPaid: false`), low allowance triggers pre-flight official quota checks, and short-term caching avoids repeat spend; requests run once without automatic retries.
- **Budgeted studies**: one `zhihu_study` pass makes at most 6 upstream calls with a max 30-day briefing window; excerpts and summaries are not full text, and report export needs a writable workspace.
- **No direct publishing**: `zhihu_sync` saves/validates local drafts and uploads images (JPEG/PNG/GIF/WebP/BMP; GIF ≤ 15 MB, others ≤ 30 MB); publish via the Zhihu editor or official publishing assistant.
- **Cloud upload scope**: knowledge-base files (≤ 20 MB via UI) and draft images are uploaded to Zhihu cloud — avoid unpublished manuscripts; other clients on the same account share the official free quota.
- **Account scope**: uses the configured `Access Secret` only; OAuth account switching, top-ups, and wallet queries stay on Zhihu.

## License

[SATA License 2.1](LICENSE)
