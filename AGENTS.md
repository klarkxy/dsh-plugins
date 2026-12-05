# AGENTS.md

klarkxy 的 DeepSeek Harness (DSH) 插件 monorepo（插件站：<https://klarkxy.github.io/dsh-plugins/>）。

机械约束已由 `pnpm check` 与 `pnpm site:market:check` 强制校验（含 `scripts/dsh-dependencies.test.mjs`、`scripts/plugin-settings.test.mjs`、`scripts/plugin-i18n.test.mjs`、`scripts/release-state.test.mjs`、`scripts/docs-hygiene.test.mjs`、`site/site.test.mjs`）。以下仅保留无法代码化的判断准则：

## 排查与实现判断

- **先查本仓再看上游**：功能异常时先排查本仓库插件源码、配置与最近提交，确认无误后再对照宿主或上游；涉及宿主行为的结论必须基于实测证据。
- **文档只面向用户**：`README.md` / `README.en.md` 只回答做什么、怎么装、怎么用与主要限制；内部 API、存储路径、schema 与迁移细节留在源码与提交信息中。
- **全局事件默认限真人顶层会话**：挂在 `agent/pre-step`、`agent/turn-stopping`、`agent/status`、`session/event` 等全局事件上的写入/模型调用，默认使用 `plugin-kit` 的 `isSubagentSession(session)` 仅覆盖真人顶层会话；确需跨子线程时必须显式 opt-in 并在代码注释说明理由。
- **共享设置栏目不是业务依赖**：多插件共用的设置栏目由 `plugin-kit` 基础设施持有，任一参与插件单独启用都应挂载该栏目，参与插件之间不得互相依赖或重复注册独立设置页。
- **站点数据单一真源**：`site/catalog.json` 是插件站点唯一手工维护的数据文件；改动后同步运行 `pnpm release:docs` 与 `pnpm site:market`。

## 验收与协作边界

- **可见 UI 改动附真实 GIF**：改动用户在 DSH 中可见或可交互的界面时，按 `CONTRIBUTING.md` 使用 `.agents/skills/dsh-web-acceptance/` 在隔离环境中录制真实 GIF 附于 PR 正文（纯文档/服务端/测试改动说明原因即可）。
- **仓库写入边界**：施工与审查代理不直接推送 `main`、不合并 PR、不开启 auto-merge、不强推或删除分支；推送前确认目标 PR 仍处于 open 且远端 head 未漂移。
