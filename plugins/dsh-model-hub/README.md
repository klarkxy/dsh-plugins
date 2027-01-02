# 子代理

<!-- release-state-note -->

简体中文 / [English](README.en.md)

配置新建 DeepSeek Harness 子代理可用的模型、思考强度与任务倾向，并在会话顶栏子代理弹层中只读查看每个子代理最后使用的真实路线。

![子代理配置演示：添加模型、设置思考强度、填写任务倾向并开启子代理选模](docs/model-hub-settings.gif)

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-hub.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-hub)

## 路由与追踪一览

![子代理模型名单配置、主代理委派与顶栏弹层只读追踪流程](docs/model-hub-flow-zh.svg)

| 设置页（浅色） | 设置页（深色） |
| --- | --- |
| ![浅色主题下的「设置 → 子代理」配置界面](docs/model-hub-settings-light.png) | ![深色主题下的「设置 → 子代理」配置界面](docs/model-hub-settings-dark.png) |

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-model-hub
```

把 `web` 换成你的 profile 名，安装后重启 profile 即可在「插件 → 子代理 → 设置」中配置。

## 核心能力

| 场景 | 说明 |
| --- | --- |
| **可用模型与强度** | 添加、替换或移除允许的模型，按模型指定思考强度与可选任务倾向（失焦自动保存）；需至少添加一个模型才能开启「启用子代理选模」。 |
| **并行度引导** | 启用选模且选用高思考强度或慢速模型时，自动提示主代理减少并行拆分线索，避免过度并发。 |
| **菜单自动升级** | 若同时安装「模型选择器」（`@klarkxy/dsh-model-picker`），此处的模型菜单自动升级为共享选择器；未安装时保持内置菜单。 |
| **顶栏只读追踪** | 在会话顶部的子代理数量或面包屑弹层中，直接查看每个子代理最后一次模型请求的真实模型与思考强度。 |

## 主要限制

- 模型名单仅对新建会话生效，已有会话沿用创建时的名单；思考强度仅用于新建子代理，不改动运行中的子代理。
- 显式选模需要宿主委派工具支持指定模型；省略模型时仍继承父代理模型。
- 顶栏弹层仅对已发起模型请求的子代理显示路线，外部子代理和尚未发起请求的子代理无路线可显。
- 模型与强度选项来自宿主目录，读取失败可点击「重试」；他处修改会自动同步，发生冲突按提示刷新核对后再试。

## 许可证

[SATA License 2.1](LICENSE)

慢速或高思考强度子代理路线的并行线索指引参考 [google-gemini/demolab](https://github.com/google-gemini/demolab)（Apache-2.0），详见 [NOTICE.md](NOTICE.md)。
