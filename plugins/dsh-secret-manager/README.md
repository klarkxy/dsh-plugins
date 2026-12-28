# 密钥管理器

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在对话之外安全收集与管理密钥：输入值直达本机宿主、永不进入对话，模型只拿到 `secret://<slot>` 引用，权限按当前会话分别限定为 shell 环境变量或精确 HTTPS 来源。

![掩码弹窗在对话外录入或复用密钥，并按会话勾选 Shell 环境变量或精确 HTTPS 来源授权](docs/demo.gif)

## 安全边界与纵深防护

![密钥管理器安全边界与三层防泄漏守卫](docs/security-flow-zh.svg)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-secret-manager
```

把 `web` 换成你的 profile 名并重启，在插件列表中确认启用「密钥管理器」。

## 使用

| 入口 / 工具 | 用途 | 关键保障 |
| --- | --- | --- |
| `request_secret` | 弹出专用掩码窗口收集或复用密钥，并申请本会话授权 | 输入值直达宿主不进对话；shell 与 HTTPS 权限独立勾选；关闭即拒绝并清空 |
| `secret_status` | 查询已保存的 `secret://<slot>` 引用与对应变量名 | 仅返回名称与状态，永不读取或回显明文 |
| `secret_http` | 向本会话已获授权的精确 `https://` 来源附带认证头请求 | 拒绝跨域、明文 HTTP 与重定向，响应正文自动脱敏 |
| **设置 → 密钥管理器** | 新增、替换、删除密钥，或一键撤销当前 / 全部会话授权 | 所有值始终掩码不回显；撤销权限不删除密钥本身 |

![设置中的密钥管理器页面](docs/settings.png)

> 宿主端默认同时启用三层防泄漏守卫（可在插件配置中调整）：本机凭据文件遮蔽（`dsh` / `cloud` / `registry`，`git` 与 `npm` 按需开启）、向对话索密及明文令牌参数拦截、以及工具结果写入历史前的 `[REDACTED:...]` 兜底脱敏。

## 主要限制

- **本机明文落盘**：密钥由宿主凭据存储以明文保存在本地（引用管理器而非加密保险箱），能读取 DSH 数据目录的本机程序或用户均可读取。
- **脱敏边界与 shell 风险**：工具结果脱敏仅覆盖正常提交的返回值，不覆盖命令实时流式输出、溢出文件、编码变形输出或外部日志；授予 shell 权限后该会话命令可读取对应 `DSH_SECRET_*` 变量，请谨慎授权。
- **按会话与时长严控**：授权仅对批准它的当前顶层会话有效，**不继承给子代理**，约 1 小时过期，替换/删除密钥或重启宿主立即清除；未确认请求约 5 分钟过期。
- **Shell 与 HTTP 范围**：shell 注入仅支持原生非持久 shell；`secret_http` 仅允许精确 `https://` 来源（不支持通配域名、HTTP、URL 内嵌凭据或重定向）并受响应体积上限约束。
- **显式确认**：包含常见令牌格式的工具参数会被直接拦截，其余未识别文本不会自动改写；所有保存、授权、替换与撤销均需你手动确认。
- **凭据遮蔽失败阻断**：启用凭据文件遮蔽时，若保护性遮蔽文件不可用或未通过校验，Linux `bwrap` 沙箱命令会被直接拒绝执行，而不会在未遮蔽的情况下继续运行。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-secret-manager.svg)](https://www.npmjs.com/package/@klarkxy/dsh-secret-manager)

## 许可证

[SATA License 2.1](LICENSE)
