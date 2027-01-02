# FX Twitter 工具

<!-- release-state-note -->

简体中文 / [English](README.en.md)

为 DSH 智能体提供六个只读的 X/Twitter 读取工具，数据来自公开的 FxTwitter API，无需登录账号或 API Key。

## 工具

| 工具 | 作用 |
| --- | --- |
| `x_post` | 读取单条帖子（帖子 URL 或纯数字 ID） |
| `x_thread` | 展开一条推文串 |
| `x_conversation` | 读取推文串上下文与回复，可按点赞或时间排序并翻页 |
| `x_profile` | 读取一个账号的资料 |
| `x_user_media` | 列出账号带媒体的帖子，支持翻页 |
| `x_user_articles` | 列出账号的文章，支持翻页 |

## 使用

安装后在任意会话中直接调用上述工具即可。帖子目标可以是完整 URL（支持 x.com、twitter.com、fxtwitter.com、fixupx.com、vxtwitter.com、twittpr.com）或 1–25 位数字 ID；账号参数可以是 `@name`、裸 handle、主页 URL 或 `id:<rest_id>`。

所有工具只读，帖子正文完整返回、不做截断；结果同时提供结构化的规范化对象和便于模型阅读的文本。接口或参数出错时返回可读的错误文本而不是中断会话。

## 主要限制

- X 的关键词搜索接口目前在上游不可用（HTTP 503），需要搜索时请使用宿主的 `web_search`。
- 上游的账号时间线接口目前返回 HTTP 500，因此本插件不提供纯按时间排列的最近帖子列表，可用 `x_user_media` 或 `x_user_articles` 代替。
- 固定访问 FxTwitter 公共实例 `https://api.fxtwitter.com`，不支持配置自建地址；公共实例的速率限制约为每 IP 每分钟 1000 次请求。
- 只读工具，不提供发帖、回复、点赞等写操作，也不需要任何凭据。

## 许可证

[SATA License 2.1](LICENSE)
