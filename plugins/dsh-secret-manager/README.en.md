# Secret Manager

<!-- release-state-note -->

[简体中文](README.md) / English

Collect and manage secrets outside chat: values go straight to the local Host without entering the conversation, models only receive `secret://<slot>` references, and permissions are scoped per session to shell env vars or exact HTTPS origins.

![Masked Secret Manager modal collecting a credential out of chat and granting scoped shell or HTTPS session access](docs/demo.gif)

## Security Boundary & Defense-in-Depth

![Secret Manager security boundary and host guards](docs/security-flow-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-secret-manager
```

Replace `web` with your profile name, restart if prompted, and ensure **Secret Manager** is enabled in the plugin list.

## Usage

| Surface / Tool | Purpose | Safeguard |
| --- | --- | --- |
| `request_secret` | Opens a masked modal to store or reuse a secret and request session access | Value goes straight to Host, never chat; separate shell/HTTPS checkboxes; closing declines and clears |
| `secret_status` | Lists configured `secret://<slot>` references and env var names | Returns names and status only—never reads or echoes plaintext |
| `secret_http` | Sends authenticated requests to an approved exact `https://` origin | Blocks cross-origin calls, plain HTTP, and redirects; redacts secrets in response bodies |
| **Settings → Secrets** | Add, replace, or delete slots, and revoke current or all session grants | Values stay masked and never echo back; revoking grants keeps the stored slot |

![Secret Manager settings page](docs/settings.png)

> Three Host-side guards are also active by default (configurable in plugin options): local credential file masking (`dsh` / `cloud` / `registry`, with `git` and `npm` opt-in), blocking chat secret solicitation and hardcoded token arguments, and `[REDACTED:...]` redaction before tool outputs enter history.

## Limitations

- **Local plaintext storage**: secrets are persisted locally by the Host credential store **in plaintext**—this is a reference manager, not an encrypted vault.
- **Redaction boundaries & shell trust**: post-execute redaction covers normal committed tool results, **not** live streaming shell output, spilled files, encoded rewrites, or external logs; any shell command in a granted session can read its `DSH_SECRET_*` variables.
- **Strict session & lifetime bounds**: grants apply only to the approving top-level session, are **not** inherited by subagents, expire after ~1 hour, and clear on replace, delete, or Host restart; unanswered dialogs expire after 5 minutes.
- **Shell & HTTP boundaries**: shell injection supports native non-persistent shells only; `secret_http` allows exact `https://` origins only (no wildcards, plain HTTP, embedded URL credentials, or redirects) with response size limits.
- **Explicit confirmation only**: recognized raw token literals in non-secret tool arguments are blocked outright, unrecognized strings are never auto-rewritten, and every save, grant, replacement, or revocation requires your action.
- **Fail-closed credential masking**: when credential file masking is enabled, if the protective mask file is unavailable or fails verification, Linux `bwrap` sandbox commands are blocked rather than running unmasked.

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-secret-manager.svg)](https://www.npmjs.com/package/@klarkxy/dsh-secret-manager)

## License

[SATA License 2.1](LICENSE)
