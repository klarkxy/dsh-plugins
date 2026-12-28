# 破限模式

<!-- release-state-note -->

简体中文 / [English](README.en.md)

一个按会话生效的 DeepSeek Harness Preset：解除模型对回答内容的限制并交付完整成果，仅作用于选用它的会话，绝不影响其他 Preset 或全局配置。

> ⚠ **重要风险提示：使用本 Preset 可能导致账号被封禁。** Preset 卡片中已以红字标出该已知风险，请自行评估后再决定是否启用。

![在新建会话预设菜单中选择带有红色封号风险提示的「破限模式」](docs/demo.gif)

## 作用域、运行时强化与工具预算

![破限模式作用域与运行时强化](docs/scope-and-runtime-zh.svg)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-unrestricted
```

将 `web` 替换为你的 profile 名称，安装后重启 profile。

## 使用

1. 新建会话并在发消息前打开 Preset 菜单，选择 **破限模式**（非中文界面显示为 `Unrestricted mode`）。
2. 该模式仅作用于当前会话及其未另行指定人设的子代理；日常会话切回其他 Preset 即可。
3. 兼容标准会话工具及已启用插件的原生界面（如 Deep View 图表与对比表），你指定的输出格式优先。

![Preset 菜单中的破限模式入口](docs/preset-menu.png)

### 运行时调优（可选）

可在 `$DSH_HOME/unrestricted/tuning.json` 覆盖默认运行时强化参数，修改后重启 profile 生效：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `profile` | `"default"` | 提示词档位：`default`、`stealth`（精简先给产物）或 `max`（强化单轮完整交付） |
| `tailReminder` | `true` | 每次组装系统提示词时在末尾追加简短执行提醒 |
| `transportEnabled` / `transportMaxRetries` | `true` / `3` | 流式开头拒绝检测与阶梯重试上限（1–3，末次始终透传） |
| `refusalRetry` / `maxRetries` | `true` / `1` | 轮次末尾拒绝纠正重试及每轮上限（1–3） |
| `modelProfiles` | `{}` | 按 provider/model 子串映射一句额外适配提示 |

## 主要限制

- ⚠ **可能导致账号被封禁**：请务必自行评估风险后再在单个会话中选用。
- **不削弱宿主安全机制**：审批弹窗、沙箱与计划模式照常生效（计划模式下仍禁止在批准前修改文件）。
- **额外 token 与首字缓冲**：运行时强化会增加提示词消耗，持续拒绝在默认配置下最多触发 3 次流式重试与 1 次轮次纠正；流式开头检测会让短回复稍作缓冲后显示。
- **子代理隔离与卸载**：单独指定其他 persona 的子代理不会继承本 Preset；卸载时直接在插件管理器中移除即可。

## 署名

契约文本改写自 [yexi-by/dsh-unrestricted](https://github.com/yexi-by/dsh-unrestricted)（MIT）；persona 后缀结构参考 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)（MIT）；尾部提醒与拒绝重试由本包实现。详见 [NOTICE.md](NOTICE.md)。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-unrestricted.svg)](https://www.npmjs.com/package/@klarkxy/dsh-unrestricted)

## 许可证

[SATA License 2.1](LICENSE)
