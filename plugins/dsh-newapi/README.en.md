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
| 5. Non-chat services (optional) | Configure default image, TTS, STT, and video models under **Non-chat default services**, then use natural language or slash commands in chat. |

## Non-Chat Services: Image, Audio, and Video

Image, speech, and video models on a New API site do not need to appear in the chat model picker. The plugin keeps a separate non-chat model catalog (leaving chat provider profiles untouched), supports configuring default services, and lets you use them directly inside a conversation.

### Configure defaults

In **Settings → New API → Non-chat default services**, pick a default site, model, optional group, and per-service defaults:

| Service | Gateway endpoints | Default parameters |
| --- | --- | --- |
| Image generation & edit | `/v1/images/generations`, `/v1/images/edits` | Default size, quality, image count |
| Text to speech (TTS) | `/v1/audio/speech` | Default voice, speed, format (mp3 / wav / flac / opus) |
| Speech to text (STT) | `/v1/audio/transcriptions`, `/v1/audio/translations` | Language hint, translate-to-English toggle |
| Video generation | `/v1/videos`, `/v1/video/generations` | Protocol mode (`auto` bridges both), duration, size, aspect ratio, resolution |

- Non-chat models are auto-detected from site endpoint types, model tags, and naming rules. Expand **Non-chat models** on a site card to toggle capability tags manually or tag a custom model alias by ID. Editing these tags preserves existing chat capability overrides.
- Requests authenticate with the group `sk-` token (not the `nap_` personal access token). Without a group override, the plugin prefers a group already enabled and offering that model; if you explicitly choose a group, the plugin creates or reuses that group's `dsh-auto-<group>` inference token without toggling chat groups or registering chat model providers.
- Leaving a default model ID blank means that default is unset; calls can still pass a `model` override or `--model` flag.

### Use inside a conversation

**1. Ask the assistant naturally (agent tools)**

Describe what you want in plain language; the assistant calls the matching tool with your defaults (and can override model, group, size, voice, etc. per call):

- "Draw a cat on a neon street in the rain, square format."
- "Replace the background of this image with a beach sunset." (Attach the image first; the assistant passes the session image attachment as input.)
- "Read this passage aloud with voice alloy at a slower speed."
- "Transcribe this recording" or "Translate this audio into English." (Works with uploaded session audio attachments or workspace audio files.)
- "Generate a 5-second 16:9 video of waves crashing on rocks." For long videos, ask for background mode to get notified on completion.

**2. Type a slash command (no LLM round-trip)**

Slash commands call New API non-chat services directly and render rich cards in the active conversation transcript: click-to-enlarge images, inline audio/video players, and copyable transcripts. Neither the command nor its result is added to the chat model's message context. On a brand-new blank hero session (before any model turn), the host stays on the hero view; ask the assistant naturally or start one message first, then use slash commands.

| Command | Purpose | Useful flags |
| --- | --- | --- |
| `/newapi-image <prompt>` | Generate images | `--model`, `--group`, `--site`, `--size`, `--quality`, `--n` |
| `/newapi-edit <instruction>` | Edit images (attach reference image first, or pass `--path`) | `--model`, `--group`, `--size`, `--n` |
| `/newapi-tts <text>` | Synthesize speech | `--voice`, `--speed`, `--format`, `--model`, `--group` |
| `/newapi-stt [audio path]` | Transcribe audio (attach an audio file or give a path) | `--language`, `--model`, `--group`, `--translate` (to English) |
| `/newapi-video <prompt>` | Generate video (optional first-frame image) | `--duration`, `--ratio`, `--size`, `--model`, `--group`, `--background` |

Put flags before the prompt text, for example:

```text
/newapi-image --size 1536x1024 Misty forest lake at dawn, watercolor illustration
/newapi-tts --voice alloy Welcome back
/newapi-video --duration 5 --ratio 16:9 Ocean waves hitting rocks, cinematic slow motion
```

### File storage and model visibility

- Outputs are saved into `newapi-media/` inside the current session workspace by default (tools accept `outputDir` for another workspace subfolder) and persisted as session attachments, so cards keep working after reloads and restarts.
- Image generation and edit tool results include image references plus ready-to-paste Markdown image lines, so the model embeds the image inline in its final reply (outside the collapsed tool-process group); vision-capable models also see the image and can iterate on it, and expanding the tool row shows the rich tool card. Audio and video are passed to the model as file paths/attachment IDs and rendered as players in the UI.
- Cards load images, audio, and video through the host-authenticated attachment streaming endpoint (with range seeking); browser pages never see gateway tokens.

## Limits
- Non-chat coverage includes OpenAI-compatible image generation/edits, speech synthesis, speech transcription/translation, and New API's OpenAI video protocol plus the unified video task endpoint. Vendor-specific Midjourney `/mj/*` and Suno music task routes are out of scope.
- Auto-detection relies on site endpoint types and model naming; tag custom aliases manually under **Non-chat models** when a rule misses them.
- Saving media requires a writable workspace: read-only sandbox mode refuses before sending a billable upstream request. Inline video calls wait up to 10 minutes by default; on timeout the remote task is kept and its ID is returned for `newapi_video_task`, or use background mode.
- The UI's built-in read-aloud button and microphone input still use providers configured for DSH's built-in speech packages, independently of this plugin's in-conversation TTS and transcription.
- Image edits and task-backed image models block inside the gateway (New API's default protocol timeout is around 600 seconds); upstream video failures surface the gateway's failure reason.
- Pure slash commands run on a brand-new blank session write log-only command events; the host keeps the hero view until `turn/start`, so run them inside an active conversation or start one message first.
- Only models available in an enabled group with a working key and not disabled in the plugin are exposed; Responses-only models are omitted.
- Providers are registered dynamically for the plugin's active lifetime; disabling or uninstalling removes all generated providers without touching manually configured ones.
- Unticking, disabling, or removing a site clears local providers and credential references without revoking remote group tokens; remove sites on the plugin page first if you also want stored site records cleared.
- Capabilities prefer site metadata and public model catalogs with conservative fallbacks; shown balances and prices are estimates, while actual billing is authoritative in the New API console.

## License

[SATA License 2.1](LICENSE)
