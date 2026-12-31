# FX Twitter Tools

<!-- release-state-note -->

[简体中文](README.md) / English

Six read-only X/Twitter tools for DSH agents, backed by the public FxTwitter API. No account login or API key is needed.

## Tools

| Tool | Purpose |
| --- | --- |
| `x_post` | Read one post from a post URL or numeric id |
| `x_thread` | Unroll a thread |
| `x_conversation` | Read a thread with its replies, ordered by likes or recency, with cursor paging |
| `x_profile` | Read one account profile |
| `x_user_media` | List an account's posts that carry media, with cursor paging |
| `x_user_articles` | List an account's articles, with cursor paging |

## Usage

Once installed, call the tools directly in any session. A post target may be a full URL (hosts: x.com, twitter.com, fxtwitter.com, fixupx.com, vxtwitter.com, twittpr.com) or a 1–25 digit numeric id; an account target may be `@name`, a bare handle, a profile URL, or `id:<rest_id>`.

Every tool is read-only, returns the full post text without truncation, and provides both a normalized structured value and compact readable text. API or argument problems come back as readable error text instead of aborting the session.

## Limitations

- X keyword search is unavailable upstream right now (HTTP 503); use the host's `web_search` when you need to search.
- The upstream account timeline endpoint returns HTTP 500, so a plain recent-post timeline is deliberately not offered; use `x_user_media` or `x_user_articles` instead.
- Talks only to the public FxTwitter instance at `https://api.fxtwitter.com` with no self-host option; the public instance allows about 1000 requests per minute per IP.
- Read-only: there are no write operations such as posting, replying, or liking, and no credentials are used.

## License

[SATA License 2.1](LICENSE)
