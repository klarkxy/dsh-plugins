# Contributing

English / [简体中文](CONTRIBUTING.md)

This repository is a DeepSeek Harness plugin monorepo. Build and test the package you changed. Record interface acceptance with the repo-level `dsh-web-acceptance` skill.

## Before pushing

```sh
pnpm check
```

For a one-package change, run that package's `build`, `typecheck`, and `test`. After changing the acceptance runner, run `pnpm test:acceptance`. `pnpm check` includes it.

Do not bump plugin versions or publish from a feature PR. Release rules are in [RELEASING.md](RELEASING.md).

## Pull requests

Open the pull request against `main`. Keep it to one change. Write the title as a sentence someone can review.

## User-visible interface

When a PR introduces noticeable UI or interaction changes, use `.agents/skills/dsh-web-acceptance/` to verify them in an isolated DeepSeek Harness instance and include screenshots, a GIF, or verification notes (scenarios and results) in the PR body as helpful.

The script starts an isolated `dsh web` in a temporary home, exchanges the launch token for an HttpOnly cookie, and writes screenshots and GIFs outside the checkout. Do not use a personal home, keys, accounts, production, or paid APIs, and keep temporary capture files off the code branch. `--mock-shell` is the no-service shell smoke.

Docs, server-only, test, or minor copy changes do not need a recording.

## Plugin READMEs and the site

This rule covers each plugin's bilingual README and its page on the plugin site. New plugins meet it before merging; maintainers backfill older ones.

**READMEs should carry a real demo image.** A plugin with a user-visible interface places at least one real screenshot or GIF right after the overview in both the Chinese and English README, captured from the plugin's own code in an isolated `dsh web` via `.agents/skills/dsh-web-acceptance/`. Update the image after major interface changes. Pure shared libraries with no interface may state that in the README instead.

**Images stay out of the npm package.** GIFs and large images live on the `docs/demo-assets` branch (file names carry the plugin name or PR number), and READMEs reference them by absolute URL:

```text
https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/<file>
```

Small static screenshots may live in the plugin's `screenshots/` or `docs/` directory (make sure `files` in `package.json` does not ship them) and be referenced by relative path.

**The README is the single source of user docs**: maintain positioning, the demo image, install, usage, and key limitations—including full configuration details—directly in each plugin's bilingual `README.md` / `README.en.md`. When building the site, the latest repo README is rendered directly and duplicate chrome blocks (the opening summary paragraph, standard Install section, image-only Demo heading, and standard License section) are stripped automatically.

**Catalog and root README sync.** Register published plugins in `site/catalog.json` (`title`, `summary`, category, and metadata), then run `pnpm release:docs` to sync the root README tables rather than duplicating copy in multiple places.

**Download charts maintain themselves.** Published plugins carry a Downloads section after the demo image, and the root README shows the aggregate trend. `scripts/npm-download-charts.mjs` renders the SVGs from the official npm downloads API, and a workflow refreshes `downloads-*.svg` on the `docs/demo-assets` branch every day; READMEs only link the images and never hard-code numbers.

## Acceptance tooling stays out of npm packs

`.agents/` is developer tooling. Plugin `files` lists do not ship it, and the root `.npmignore` excludes it. Do not put acceptance artifacts in a plugin package.
