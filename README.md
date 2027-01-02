# dsh-plugins

简体中文 / [English](README.en.md)

klarkxy 的 DeepSeek Harness（DSH）插件集合，可前往[插件站点](https://klarkxy.github.io/dsh-plugins/)浏览安装命令、版本动态与完整说明。

![klarkxy DeepSeek Harness 插件生态总览](docs/assets/ecosystem-zh.svg)

## 精选演示

| [**Deep View 智能界面**](plugins/dsh-deep-view/README.md) · 正文内流式卡片与交互图表 | [**工具轨迹**](plugins/dsh-tool-graph/README.md) · Git 式并行工具调用轨迹图 |
| --- | --- |
| ![Deep View 智能界面演示](plugins/dsh-deep-view/docs/streaming-skeleton.gif) | ![工具轨迹演示](plugins/dsh-tool-graph/docs/demo.gif) |
| [**模型选择器**](plugins/dsh-model-picker/README.md) · 元素周期表式选模卡片与思考强度 | [**New API 网关**](plugins/dsh-newapi/README.md) · 余额、分组倍率同步与原生提供商 |
| ![模型选择器演示](plugins/dsh-model-picker/docs/model-picker-demo.gif) | ![New API 网关演示](plugins/dsh-newapi/docs/newapi-demo.gif) |
| [**侧栏布局**](plugins/dsh-sidebar-layout/README.md) · 常规 / 抽屉 / 正文三模式切换 | [**字体**](plugins/dsh-font/README.md) · 自定义界面、对话、代码与终端字体 |
| ![侧栏布局演示](plugins/dsh-sidebar-layout/docs/demo.gif) | ![字体设置演示](plugins/dsh-font/docs/demo.gif) |
| [**密钥管理器**](plugins/dsh-secret-manager/README.md) · 对话外安全收集密钥与会话隔离 | [**会话管理**](plugins/dsh-session-manager/README.md) · 跨目录会话检索、临时工作区与续写 |
| ![密钥管理器演示](plugins/dsh-secret-manager/docs/demo.gif) | ![会话管理演示](plugins/dsh-session-manager/docs/workspace-picker.gif) |
| [**子代理**](plugins/dsh-model-hub/README.md) · 子代理模型名单、思考强度与顶栏路线追踪 | [**DSH 文档**](plugins/dsh-dev-index/README.md) · 插件页内嵌中英官方文档与只读工具 |
| ![子代理配置演示](plugins/dsh-model-hub/docs/model-hub-settings.gif) | ![DSH 文档演示](plugins/dsh-dev-index/docs/demo-zh.gif) |

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-current-title
```

将 `web` 替换为你的 profile 名并在安装后重启；依赖的共享库会自动随插件安装。也可启用实验性「自定义插件市场」组合包后，在「插件 → 发现 → 添加索引源」中输入：

```text
https://raw.githubusercontent.com/klarkxy/dsh-plugins/main/index.json
```

<!-- plugin-release-states:start -->
## 插件

| 分类 | 包 | 说明 |
| --- | --- | --- |
| 工作方式 | [`@klarkxy/dsh-git-commit`](plugins/dsh-git-commit/README.md) | **Git 提交**：在对话里提交工作区改动，由模型分组并生成 Git 提交信息。 |
| 工作方式 | [`@klarkxy/dsh-font`](plugins/dsh-font/README.md) | **字体**：自定义 Web GUI 的界面、对话、代码与终端字体及字号，支持更换字体族与调整排版。 |
| 工作方式 | [`@klarkxy/dsh-unrestricted`](plugins/dsh-unrestricted/README.md) | **破限**：解除模型回答限制并交付完整成果的会话预设（Preset），只作用于选用它的会话；可能导致账号被封禁。 |
| 工作方式 | [`@klarkxy/dsh-deep-view`](plugins/dsh-deep-view/README.md) | **Deep View 智能界面**：在正文中组合流式界面、内联 HTML 卡片、原生图表、交互数学、节点图、地图与可调估算，让模型用合适的界面表达并接收你的操作。 |
| 工作方式 | [`@klarkxy/dsh-secret-manager`](plugins/dsh-secret-manager/README.md) | **密钥管理器**：在对话之外安全收集与管理密钥，工具只拿到引用，权限按会话限定。 |
| 工作方式 | [`@klarkxy/dsh-prompt-override`](plugins/dsh-prompt-override/README.md) | **提示词优化**：为 DSH 原生系统提示词补上通用工作规范，并改写过于简略的内置工具指引，对所有会话生效。 |
| 工作方式 | [`@klarkxy/dsh-sidebar-layout`](plugins/dsh-sidebar-layout/README.md) | **侧栏布局**：在常规、抽屉、正文三种方式之间切换右侧边栏布局，并提供 open_sidebar 工具让智能体直接在侧栏打开文件或网页预览。 |
| 工作方式 | [`@klarkxy/dsh-tool-graph`](plugins/dsh-tool-graph/README.md) | **工具轨迹**：把对话里的工具调用与嵌套调用画成 Git 式轨迹图，用彩色侧线展示并行重叠，并支持折叠与缩略滚动条。 |
| 会话与记忆 | [`@klarkxy/dsh-current-title`](plugins/dsh-current-title/README.md) | **自动标题**：会话标题跟随最新任务自动更新，手动改过的名字不会被覆盖；自动重命名与人工命名两不误。 |
| 会话与记忆 | [`@klarkxy/dsh-session-manager`](plugins/dsh-session-manager/README.md) | **会话管理**：跨工作目录搜索和阅读 DeepSeek Harness 会话，使用临时工作区；空输入一键续写或自动继续，久离回来给出摘要与上下文压缩建议；可选择让 agent 分叉当前会话。 |
| 会话与记忆 | [`@klarkxy/dsh-context-cleaner`](plugins/dsh-context-cleaner/README.md) | **上下文面板清理**：隐藏 dsh-context 仪表盘顶部的插件信息与推广卡片。 |
| 模型与联网 | [`@klarkxy/dsh-zhihu`](plugins/dsh-zhihu/README.md) | **知乎**：知乎站内与全网搜索、热榜、直答、知识库、问题与创作数据、草稿配图，以及深度研究、知乎观察和近 30 天速览的取证与本地报告。 |
| 模型与联网 | [`@klarkxy/dsh-model-hub`](plugins/dsh-model-hub/README.md) | **子代理**：配置子代理模型与思考强度，并查看最后使用的模型。 |
| 模型与联网 | [`@klarkxy/dsh-model-picker`](plugins/dsh-model-picker/README.md) | **模型选择器**：在输入框用元素周期表式卡片或可搜索列表选择模型和思考强度；其他插件可复用。 |
| 模型与联网 | [`@klarkxy/dsh-newapi`](plugins/dsh-newapi/README.md) | **New API 网关**：接入 New API 站点账号，同步模型目录、分组倍率与余额，并按勾选分组生成宿主原生模型提供商。 |
| 模型与联网 | [`@klarkxy/dsh-fxtwitter`](plugins/dsh-fxtwitter/README.md) | **FX Twitter 工具**：为智能体提供六个只读的 X/Twitter 读取工具：单条帖子、推文串、回复会话、账号资料、带媒体帖子与文章；基于公开的 FxTwitter 接口，无需登录或 API Key。 |
| 插件开发 | [`@klarkxy/dsh-dev-index`](plugins/dsh-dev-index/README.md) | **DSH 文档**：在插件页浏览 DSH 官方开发文档；Creator 模式下智能体另获两个只读工具检索文档与核对插件（dsh_docs、dsh_plugins）。 |

共享库：[`@klarkxy/dsh-plugin-kit`](plugins/dsh-plugin-kit/README.md)（插件共享库）、[`@klarkxy/dsh-model-route`](plugins/dsh-model-route/README.md)（模型路由字段契约），由依赖它们的插件自动安装。

## 插件生命周期

上表已列出的站点目录包均处于已发布（`published`）状态，后续版本按正常更新流程维护；下表仅列出尚未纳入站点目录的包：

| 包 | 生命周期 | 说明 |
| --- | --- | --- |
| [@klarkxy/dsh-acp-agents](plugins/dsh-acp-agents/README.md) | 草稿 (`draft`) | ACP 智能体桥接处于开发中，尚未进入发布验收。 |
| [@klarkxy/dsh-doro-mode](plugins/dsh-doro-mode/README.md) | 草稿 (`draft`) | 独立 Doro 模式插件开发中，尚未进入首次发布测试。 |
| [@klarkxy/dsh-quick-review](plugins/dsh-quick-review/README.md) | 测试中 (`testing`) | 只读评审会话与侧边栏标签页已完成首次发布验收；首次 npm 发布走手动 first_release 流程。 |
<!-- plugin-release-states:end -->

## 下载量

[![全部插件 npm 每日下载量](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-all.svg)](https://www.npmjs.com/~klarkxy)

## 开发

需要 Node.js 24+ 与 pnpm：

```bash
pnpm install
pnpm check
```

贡献要求见[参与贡献](CONTRIBUTING.md)，发布流程见[发布指南](RELEASING.zh-CN.md)。

## 许可证

[SATA License 2.1](LICENSE)
