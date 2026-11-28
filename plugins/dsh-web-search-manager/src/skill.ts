// The deep-research workflow is adapted from google-gemini/demolab
// skills/deep-research/SKILL.md (commit 6a5e364114af46a31afd64f833a41e3d83271da6),
// Copyright Google LLC, licensed under the Apache License, Version 2.0:
// https://www.apache.org/licenses/LICENSE-2.0
// Changes: rewritten for DSH web_search / web_fetch and subagent tools, replies
// follow the user's language instead of Simplified Technical English.

export const DEEP_RESEARCH_SKILL_NAME = 'deep-research'

export const DEEP_RESEARCH_SKILL_DESCRIPTION = 'Multi-angle web research workflow with web_search and web_fetch: decompose the question, gather tracks in parallel, verify primary sources, and synthesize a cited report. 中文：多角度联网深度调研与带来源报告。'

export const DEEP_RESEARCH_SKILL_WHEN_TO_USE = 'Use for broad surveys, comparisons, market or technology landscape scans, and fact-heavy questions that need several verified web sources. Answer narrow single-fact lookups with one direct search instead. 中文：广度调研、方案对比、需要多个已核实来源的问题时使用。'

export const DEEP_RESEARCH_SKILL = `# Deep Research

Act as a lead researcher coordinating multi-angle web investigation with \`web_search\` and \`web_fetch\`, then synthesize a grounded report in the user's language.

## Workflow

0. **Check the tools**: When \`web_search\` is unavailable in this session, tell the user that web research cannot run here and that web search can be turned on in Settings → Web Search. When only \`web_fetch\` is unavailable, continue with search results and label findings as snippet-based rather than verified.
1. **Orient first**: Clarify scope only when it is genuinely ambiguous. Run one quick \`web_search\` to map an unfamiliar topic. Handle narrow factual questions directly or with at most 2 tracks; decompose broad surveys and comparisons into 3–5 non-overlapping sub-questions (2–3 tracks on slow or high-reasoning models).
2. **Gather in parallel**: When subagent tools such as \`subagent\` are available, spawn concurrent research subagents, giving each a distinct angle, time frame, source scope, and an explicit budget of 8–12 tool steps. When subagent tools are unavailable, run the tracks yourself in parallel batches of tool calls.
3. **Verify primary sources**: Follow up \`web_search\` hits with \`web_fetch\` on primary sources (official documentation, papers, original announcements, source code) rather than relying on snippets alone. Keep exact source URLs and verbatim figures or quotes for key claims. When a track reaches its step budget, return the verified findings together with the remaining gaps.
4. **Resolve gaps without straggler stalls**: Integrate findings as tracks finish. When most tracks are done and one has clearly stalled, stop waiting for it — interrupt it when \`interrupt_agent\` is available — and proceed with the verified results, listing its open question as a gap. Run at most one targeted follow-up pass for material gaps, and add a fresh verification check only for high-stakes or data-heavy reports.
5. **Synthesize**: Reply in the user's language with a 2-sentence top-line summary, inline clickable citations for external facts, and a brief **Unresolved** section whenever sources conflict or key data is missing. When writing the report to a standalone file, keep the chat message to a concise pointer and the key conclusions.
`
