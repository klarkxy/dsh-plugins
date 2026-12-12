# New API Gateway

<!-- release-state-note -->

[简体中文](README.md) / English

Connect New API sites to DeepSeek Harness: manage multiple site accounts, sync model catalogs, group ratios and balance, then enable groups to create or reuse group tokens and register native model providers for the plugin's active lifetime. The host's built-in pi-ai adapter handles requests, streaming, images, reasoning, retries and usage accounting.

![Settings open on status, balance and last sync; site details, account maintenance and remove stay collapsed, models can be searched, capability editors open on demand, and remove asks for confirmation](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/newapi-settings-page.gif)

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-newapi.svg)](https://www.npmjs.com/package/@klarkxy/dsh-newapi)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-newapi
```

Replace `web` with your profile name, then restart the profile. The host must include the built-in `llm` and `llm-pi-ai` runtime packages.

## Usage

- Open Settings → New API and enter the site URL, a personal access token (`nap_...`) and the numeric user ID; an alias is optional. Multiple sites are supported. When creating the token, tick Profile "View" and API keys "View", "Edit" and "View full key" (`profile:read`, `api_key:read`, `api_key:write`, `api_key:reveal`). Usage, Wallet and Account security are not needed. The add form and the Account section both list the permissions to tick.
- Optionally set a model API address per site (an http/https origin only): `/v1` inference traffic uses it, while account-management APIs continue to use the site URL.
- After sync, tick the groups you want on the site card. The first tick creates or reuses a remote `dsh-auto-<group>` token, stores the clear-text key in the host credential service, and registers a provider named `newapi-<site>-<group>` and displayed as `<site> · <group>`. Unticking unregisters that provider immediately and removes the local credential reference; the remote token is kept.
- Pick the generated provider in the session model picker. Model names include input/output price badges. The plugin page controls which models enter each provider and can override context, max output, image and reasoning capabilities per model. When a model belongs to multiple groups, the catalog previews the first 3 group price badges and lets you expand the rest with `+N`.
- The page can test group keys, show balance, announcements, pricing/catalog changes, replace the token, or temporarily disable a site.
- When the token has expired, is rejected or lacks a permission, the site card names the exact problem. A replacement token is first checked against the account and token-list permissions; if that check fails, the current token is kept.

## Limits

- The host must include the built-in `llm` and `llm-pi-ai` runtime packages (bundled with DSH).
- One provider is registered per site × group. Only models available in that group, backed by a non-rejected group key, and not disabled in the plugin are included.
- Models that only support the Responses API are not added to generated providers.
- Generated `newapi-*` providers are registered dynamically for the plugin fiber's lifetime instead of being written to `<profile>/cordis.patch.yml`. Legacy `newapi-*` entries left in `llm-pi-ai` settings by older versions are purged automatically on startup without touching manually configured providers.
- Disabling or uninstalling the plugin immediately unregisters all `newapi-*` providers and their models from the host runtime. Disabling or removing a site removes its providers and local credential references without revoking remote group tokens. To delete stored site records and credentials as well, remove the sites on the plugin page first.
- Capabilities prefer New API metadata and the public models.dev catalog; missing data falls back to conservative defaults. Balances and prices use the site's public ratios; actual billing is authoritative in the New API console.

## License

[SATA License 2.1](LICENSE)
