# New API 网关

<!-- release-state-note -->

简体中文 / [English](README.en.md)

把 New API 站点接入 DeepSeek Harness：管理多个站点账号，同步模型目录、分组倍率与余额；勾选分组后自动创建或复用分组令牌，并生成宿主原生自定义模型提供商（由内置 pi-ai 适配器负责请求、流式输出、图像、推理、重试与用量统计）。

![设置页默认只显示状态、余额和最近同步；站点详情、账号维护和移除收起，模型可搜索，能力覆盖按需展开，移除前需要确认](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/newapi-settings-page.gif)

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-newapi.svg)](https://www.npmjs.com/package/@klarkxy/dsh-newapi)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-newapi
```

把 `web` 换成你的 profile 名，安装后重启 profile。宿主需要包含内置的 `llm-pi-ai` 适配器。

## 使用

- 打开「设置 → New API」，填写站点地址、个人访问令牌（`nap_` 开头）和数字用户 ID，可另填别名；可同时添加多个站点。创建令牌时勾选：个人资料「查看」；API 密钥「查看」「编辑」「查看完整密钥」（即 `profile:read`、`api_key:read`、`api_key:write`、`api_key:reveal`）。用量、钱包、账户安全无需勾选。添加表单和「账号维护」里都会列出需要勾选的权限。
- 可为站点另填模型 API 地址（仅 http/https origin）：`/v1` 推理流量使用该地址，账号管理接口仍使用站点地址。
- 同步成功后，在站点卡片勾选要使用的分组。首次勾选时插件创建或复用远端 `dsh-auto-<分组>` 令牌，把明文密钥存入宿主凭据服务，并生成名为 `newapi-<站点>-<分组>`、显示为 `<站点> · <分组>` 的原生模型提供商；取消勾选会移除该提供商和本地密钥引用，远端令牌保留。
- 在会话模型选择器或「设置 → Models」中选择生成的提供商；模型名会带输入/输出价格徽标。插件页面仍可控制每个模型是否进入提供商，并可按模型覆盖上下文、最大输出、图像与推理能力。模型所属分组较多时，模型目录默认预览前 3 个分组价格徽标，点击 `+N` 可展开其余分组价格。
- 页面可测试分组密钥、查看余额、公告、价格与模型目录变化，也可更换令牌或临时停用站点。
- 令牌过期、被拒绝或缺少权限时，站点卡片会指出具体缺少哪一项。更换令牌时插件先用新令牌验证账户和令牌读取权限，验证失败则保留原令牌。

## 主要限制

- 宿主需要包含内置的 `llm-pi-ai` 适配器（DSH 自带）。
- 每个「站点 × 分组」生成一个提供商；只有勾选分组可用且未在插件中禁用的模型会进入该提供商。
- 只支持 Responses 接口的模型不会进入生成的提供商。
- 同步会重写插件生成的 `newapi-*` 提供商；在「设置 → Models」中手工修改这些提供商后，下次同步会被覆盖，其他提供商不受影响。
- 停用或移除站点会移除对应提供商和本地密钥引用；移除站点不会吊销远端已创建的分组令牌。卸载插件不会删除已生成的提供商或凭据；如需彻底移除，请先在插件页面删除站点。
- 能力信息优先使用 New API 返回的模型元数据和 models.dev 公共目录；缺失时使用保守默认值。余额与价格按站点公开倍率展示，实际扣费以 New API 后台账单为准。

## 许可证

[SATA License 2.1](LICENSE)
