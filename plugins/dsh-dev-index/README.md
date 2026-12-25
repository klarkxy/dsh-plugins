# DSH 文档

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在 DeepSeek Harness 内直接浏览官方开发文档；Creator 模式下还为智能体提供两个只读工具，用于检索官方文档与安装前核对插件信息。

![在插件页浏览并切换 DSH 官方文档](docs/demo-zh.gif)

## 核心能力

### 1. 插件页内嵌官方文档

打开「**插件 → DSH 文档**」即可在 DSH 内直接阅读 [DeepSeek Harness 官方文档站](https://deepseek-harness.github.io/deepseek-harness/)，支持一键切换**中文 / English**、返回文档首页或在浏览器中打开。

| 中文界面 | 英文界面 |
| --- | --- |
| ![中文文档界面](docs/docs-zh.png) | ![英文文档界面](docs/docs-en.png) |

### 2. Creator 模式只读工具

仅在 **Creator 模式**下向智能体自动注册以下两个只读工具，并引导智能体优先核对官方 API（配合 `cordis_inspect_list` 查验运行时接口）：

![Creator 模式只读工具链](docs/creator-tools-zh.svg)

| 工具 | 能力说明 |
| --- | --- |
| `dsh_docs` | 按标题、分类或路径搜索官方文档索引（`search`），并按文档 ID 分段读取正文（`fetch`）。 |
| `dsh_plugins` | 检索 klarkxy 目录、npm 或 GitHub 插件候选（`search`），查看 npm 版本与元数据（`fetch_npm`），或读取 GitHub 仓库并锁定精确 commit 引用（`fetch_github`）。 |

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-dev-index
```

将 `web` 替换为你的 profile 名称，安装后重启该 profile 即可在「插件」页中看到 **DSH 文档**。

从 GitHub 源码安装时需在 `$DSH_HOME/profiles/web/pnpm-workspace.yaml` 允许构建脚本后执行 `dsh plugin --profile web add "github:klarkxy/dsh-plugins#path:/plugins/dsh-dev-index"`：

```yaml
allowBuilds:
  '@klarkxy/dsh-dev-index': true
```

## 主要限制

- 两个工具仅在 Creator 模式下提供且严格只读，插件的安装与卸载始终由 DSH 插件管理器执行。
- 官方文档站跟随最新发布版本，内容可能与本地运行的 DSH 存在差异。
- npm 与 GitHub 元数据仅反映声明信息，不构成运行时兼容性保证，使用前请核对宿主与依赖要求。
- GitHub 查询优先复用本机已登录的 `gh` CLI（未登录时回退到匿名 API 且受每小时配额限制），插件不存储任何凭据；仓库代码清单检索（`github-code`）需先登录 `gh` CLI。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-dev-index.svg)](https://www.npmjs.com/package/@klarkxy/dsh-dev-index)

## 许可证

[SATA License 2.1](LICENSE)
