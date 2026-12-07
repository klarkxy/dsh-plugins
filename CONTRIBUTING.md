# 参与贡献

简体中文 / [English](CONTRIBUTING.en.md)

本仓库是 DeepSeek Harness 插件的 monorepo。改某个插件时，构建和测试用该包自己的脚本；隔离界面验收用仓库根的 `dsh-web-acceptance`。

## 提交前

```sh
pnpm check
```

只动了某一个包时，至少跑那个包的 `build`、`typecheck` 和 `test`。改了验收脚本时跑 `pnpm test:acceptance`。`pnpm check` 会带上它。

不要在这个流程里改插件版本或发布。发布规则见 [RELEASING.zh-CN.md](RELEASING.zh-CN.md)。

## Pull request

PR 目标分支是 `main`。一个 PR 只做一件事。标题用能看懂的完整句子。

## 用户可见界面

当 PR 涉及明显的用户可见界面或交互改动时，建议使用 `.agents/skills/dsh-web-acceptance/` 在隔离的 DeepSeek Harness 里实际验证，并在 PR 正文附上截图、GIF 或验收说明（覆盖的场景与结果）。

验收脚本在临时 home 里启动隔离的 `dsh web`，把启动 token 换成 HttpOnly cookie，并把截图和 GIF 写到仓库外面。不要用个人 home、密钥、账号、生产环境或付费接口，也不要把临时录屏产物提交进代码分支。不需要真实服务的外壳冒烟用 `--mock-shell`。

纯文档、服务端、测试或细微文案调整不必录屏。

## 插件 README 与站点介绍

这条规则约束插件的双语 README 和站点插件页。新插件合入时就要满足；旧插件由维护者逐步补齐。

**README 建议带真实演示图**。有用户可见界面的插件，双语 README 在概述之后放至少一张能说明插件用途的真实截图或 GIF（用该插件代码在隔离 `dsh web` 里通过 `.agents/skills/dsh-web-acceptance/` 录制）。界面大改后记得同步更新。纯共享库等没有界面的包在 README 里写明原因即可豁免。

**图片不进 npm 包**。GIF 与大尺寸图片统一提交到 `docs/demo-assets` 分支（文件名带插件名或 PR 号），README 用绝对地址引用：

```text
https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/<文件名>
```

小尺寸静态截图也可以放在插件目录下的 `screenshots/` 或 `docs/`（确认 `package.json` 的 `files` 不收录它们），README 里用相对路径引用。

**README 是唯一面向用户的文档正本**：双语 `README.md` / `README.en.md` 写明定位、演示图、安装、用法与主要限制；完整的使用说明和配置细节直接维护在包内 README 中。站点构建时会读取本仓库的最新 README，并自动去掉与站点页头、安装卡片、侧边信息栏重复的开篇定位段、标准安装段、纯图「演示」标题与标准许可证段。

**目录登记与同步**。收录进 `site/catalog.json` 的插件填写 `title`、`summary`、`category` 等目录字段后，运行 `pnpm release:docs` 同步根 README 表格；不要在两处重复维护简介或详情文本。

**下载量图表自动维护**。已发布插件的 README 在「演示」之后带「下载量」一节，根 README 放全体趋势图。图表由 `scripts/npm-download-charts.mjs` 从 npm 官方下载量 API 生成，workflow 每天刷新 `docs/demo-assets` 分支上的 `downloads-*.svg`；README 只引用图片地址，不在正文手写下载量数字。

## 验收脚本不进 npm 包

`.agents/` 是仓库里的开发工具。各插件的 `files` 不收录它，根目录的 `.npmignore` 也排除它。不要把验收产物放进插件包。
