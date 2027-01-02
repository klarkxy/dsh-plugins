# 知乎

<!-- release-state-note -->

简体中文 / [English](README.en.md)

把知乎接入 DeepSeek Harness 作为调研信源与草稿助手：支持三档工具权限、站内/全网搜索、热榜、知乎直答、知识库、有预算调研报告，以及草稿校验与配图上传。

![知乎设置页演示：三档工具切换（搜索/调研/全部）、发布助手凭据与用量/测试页签](docs/zhihu-settings.gif)

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-zhihu.svg)](https://www.npmjs.com/package/@klarkxy/dsh-zhihu)

## 工具档位与工作流

![知乎工具三档分级、调研报告流水线与免费额度保护](docs/zhihu-overview-zh.svg)

| 插件页「设置」标签（深色 · 全部档） | 用量与免费额度保护 |
| --- | --- |
| ![深色主题下的设置页：Access Secret、三档工具切换与发布助手凭据](docs/zhihu-settings-dark.png) | ![用量页签：免费额度调用保护与本机统计](docs/zhihu-usage.png) |

## 工具档位速查

在「插件 → 知乎 → 设置」的「凭证」页签实时切换模型可见的工具档位（默认落在「搜索」档）：

| 档位 | 模型可用能力 |
| --- | --- |
| **搜索**（默认） | `zhihu_research`：站内搜索（支持赞同/评论/时间过滤）、全网搜索（支持域名/时间过滤）、知乎热榜、知乎直答 |
| **调研** | 以上全部 + `zhihu_study`（深度研究 / 知乎观察 / 近况速览取证）+ `zhihu_study_report`（导出 `report.html / .md / .json`）+ 3 条技能路由 |
| **全部** | 以上全部 + 知识库检索与上传 + `zhihu_account`（问题推荐、回答摘要、本人创作与数据、免费额度）+ `zhihu_sync`（文章/提问/想法草稿保存、校验与配图上传） |

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-zhihu
```

把 `web` 换成你的 profile 名并重启（务必使用完整的 `@klarkxy/dsh-zhihu`）。在「插件 → 知乎 → 设置」页按三步引导填入 `Access Secret` 即可；草稿与配图另填[知乎同步助手](https://www.zhihu.com/playground/zhihu-publisher)凭据（可直接粘贴整段授权文本自动提取）。

## 主要限制

- **默认免费额度保护**：检索与开放平台查询默认关闭付费（`allowPaid: false`），额度偏低时每次请求前核验官方免费额度，并短时复用相同检索缓存；单次执行不做自动重试。
- **有预算调研**：单次 `zhihu_study` 最多发起 6 次上游请求，近况窗口最长 30 天；摘录与回答摘要非全文，导出报告需要可写工作区。
- **草稿不直接发布**：`zhihu_sync` 仅负责本地草稿保存、校验与上传配图（支持 JPEG/PNG/GIF/WebP/BMP，GIF ≤ 15 MB、其他 ≤ 30 MB），发布请在知乎编辑器或官方同步助手中完成。
- **云端上传边界**：知识库资料（单文件 ≤ 20 MB）与草稿配图会上传至知乎云端，请勿上传未发表手稿；同一账号在其他客户端的调用会消耗共享免费额度。
- **凭据范围**：仅使用当前配置的 `Access Secret` 访问对应账号，不包含 OAuth 切换、钱包查询或余额充值。

## 许可证

[SATA License 2.1](LICENSE)
