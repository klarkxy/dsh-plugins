# 子代理

<!-- release-state-note -->

简体中文 / [English](README.en.md)

配置新建 DeepSeek Harness 子代理可用的模型与思考强度，并在子代理弹层查看最后使用的模型。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-model-hub.svg)](https://www.npmjs.com/package/@klarkxy/dsh-model-hub)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-model-hub
```

把 `web` 换成你的 profile 名，安装后重启 profile。

## 使用

- **配置子代理模型**：打开「设置 → 子代理」，添加、替换或移除允许的模型，为每个模型选择思考强度，并填写可选的任务倾向（失焦自动保存）。开启「启用子代理选模」前需至少添加一个模型；这些配置供智能体委派时参考，最终选模仍由智能体决定。启用子代理选模后，若所选模型思考强度高或响应较慢，引导会要求主代理减少并行拆分的线索数量。
- **可选菜单升级**：如果同时安装了「模型选择器」（`@klarkxy/dsh-model-picker`），此处的模型菜单会升级为带搜索与推理档位滑杆的共享选择器；未安装时保持现有控件不变。
- **查看已用模型**：在会话顶部的子代理数量或面包屑切换器中打开子代理弹层，可只读查看每个子代理最后使用的模型与思考强度。

## 主要限制

- 名单修改仅对新建会话生效，已有会话继续沿用创建时保存的名单；思考强度仅用于新建子代理，不会修改正在运行的子代理。
- 显式选模需要宿主委派工具支持指定子代理模型；省略模型时仍继承父代理模型。
- 模型与思考强度选项来自宿主目录；读取失败时可点击「重试」，其他可用提供方不受影响。
- 子代理弹层依赖宿主私有的树结构与样式约定，且仅对发生过模型请求的子代理显示路由（外部子代理和尚未发起模型请求的子代理不会显示模型路由）。
- 在别处修改配置会自动同步；发生编辑冲突时按提示刷新核对后再试。

## 许可证

[SATA License 2.1](LICENSE)

慢速或高思考强度子代理路线的并行线索指引参考 [google-gemini/demolab](https://github.com/google-gemini/demolab)（Apache-2.0），详见 [NOTICE.md](NOTICE.md)。
