# New API 网关

<!-- release-state-note -->

简体中文 / [English](README.en.md)

把 New API 站点接入 DeepSeek Harness：同步余额、模型目录与分组倍率，勾选分组即自动创建令牌并动态注册为原生模型提供商。

![New API 网关设置页演示：同步余额、勾选分组、查看价格徽标与按需覆盖模型能力](docs/newapi-demo.gif)

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-newapi.svg)](https://www.npmjs.com/package/@klarkxy/dsh-newapi)

## 工作流一览

![New API 站点到原生模型提供商的动态桥接流程](docs/newapi-flow-zh.svg)

| 分组管理与倍率预览 | 模型检索与能力覆盖 |
| --- | --- |
| ![分组启用、倍率状态与密钥测试](docs/newapi-groups-light.png) | ![搜索模型、展开多分组价格徽标与覆盖上下文/图像/推理](docs/newapi-capabilities-light.png) |

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-newapi
```

把 `web` 换成你的 profile 名，安装后重启 profile 即可在「插件 → New API 网关 → 设置」中使用。

## 快速上手

| 步骤 | 操作 |
| --- | --- |
| 1. 添加站点 | 填入站点地址、个人访问令牌（`nap_` 开头，勾选个人资料「查看」及 API 密钥「查看 / 编辑 / 查看完整密钥」）和数字用户 ID；可另填别名与 `/v1` 模型地址。 |
| 2. 勾选分组 | 同步后勾选需要的分组，插件自动创建或复用远端 `dsh-auto-<分组>` 令牌并注册为 `<站点> · <分组>` 提供商。 |
| 3. 直接选模 | 在会话模型选择器中选择生成的提供商（模型名附带输入/输出价格徽标），也可按模型开关或覆盖上下文、最大输出、图像与推理能力。 |
| 4. 站点维护 | 页面支持测试分组密钥、查看余额/公告/目录变更、更换访问令牌（验证通过才替换）或临时停用站点。 |

## 主要限制

- 仅将已勾选分组内可用、密钥有效且未在插件中禁用的模型加入对应提供商；只支持 Responses 接口的模型不会进入。
- 提供商随插件运行期动态注册，停用或卸载插件会立即注销全部生成提供商，不影响手工配置的其他提供商。
- 取消勾选、停用或移除站点会清除本地提供商与密钥引用，不会吊销远端已创建的分组令牌；如需彻底清除本地站点记录，请先在插件页移除站点。
- 模型能力优先读取站点元数据与公开模型目录，缺失时回落保守默认值；余额与价格仅供预览，实际扣费以 New API 后台账单为准。

## 许可证

[SATA License 2.1](LICENSE)
