# AGENTS.md

Monorepo of DeepSeek Harness (DSH) plugins by klarkxy (plugin catalog: <https://klarkxy.github.io/dsh-plugins/>).

Mechanical constraints are enforced by `pnpm check` and `pnpm site:market:check` (`scripts/dsh-dependencies.test.mjs`, `scripts/plugin-settings.test.mjs`, `scripts/plugin-i18n.test.mjs`, `scripts/release-state.test.mjs`, `scripts/docs-hygiene.test.mjs`, `site/site.test.mjs`). Irreducible judgment calls only:

## Investigation & Implementation

- **Check this repo before upstream**: Debug local plugin code, config, and recent commits first; base any claim about DSH host behavior on direct evidence.
- **Keep READMEs user-facing**: `README.md` / `README.en.md` cover what a plugin does, how to install/use it, and major limits; keep internal APIs, storage paths, schemas, and migration details in code and commit messages.
- **Scope global events to human top-level sessions by default**: Writes or LLM calls hooked to `agent/pre-step`, `agent/turn-stopping`, `agent/status`, or `session/event` must gate on `isSubagentSession(session)` from `plugin-kit` unless explicitly opted in with a code comment explaining why.
- **Shared settings sections are not plugin dependencies**: Multi-plugin settings sections belong in `plugin-kit`; enabling any participating plugin standalone must mount the section without cross-plugin dependencies or duplicate settings pages.
- **Single source of truth for site catalog**: `site/catalog.json` is the only hand-edited catalog file; run `pnpm release:docs` and `pnpm site:market` after edits.

## UI Acceptance

- **Verify noticeable UI changes in an isolated DSH web**: When making noticeable UI or interaction changes, use `.agents/skills/dsh-web-acceptance/` (temporary isolated home, artifacts outside the checkout) and include screenshots, a GIF, or verification notes in the PR body as helpful; skip for docs, server-only, test, or minor copy edits.
