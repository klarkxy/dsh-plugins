# 工作区文件夹

<!-- release-state-note -->

简体中文 / [English](README.en.md)

为每个 DeepSeek Harness 工作区添加多个附加文件夹，在同一工作区的全部智能体对话中共同访问。

![工作区菜单进入「文件夹…」，添加附加文件夹并保存](docs/demo.gif)

## 工作机制

![主文件夹与附加文件夹共享机制](docs/architecture-zh.svg)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-workspace-folders
```

把 `web` 换成你的 profile 名，按提示重启并在插件列表中启用「工作区文件夹」。

## 使用

1. 在侧边栏打开工作区的 **⋯** 菜单，选择 **文件夹…**。
2. 弹窗顶部展示固定的主文件夹（标记为 **主要**）及当前附加文件夹列表。
3. 点击 **添加文件夹**，浏览宿主目录或输入绝对路径后点 **添加此文件夹**。
4. 点击行末 **×** 可移除附加文件夹（不删除磁盘文件），最后点 **保存**（下一轮对话生效）。

## 主要限制

- 浏览和校验的是 DSH 宿主机器上的目录（远程连接亦然），路径必须在该机器上存在且可访问。
- 主工作目录保持不变，命令、相对路径及项目配置/技能/Hook 自动发现仍以主项目为准。
- 只读会话保持只读，其他宿主审批与沙箱规则照常生效。
- 正在进行中的回合沿用启动时的目录权限，修改从下一轮生效（单个工作区最多 64 个附加文件夹）。

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-workspace-folders.svg)](https://www.npmjs.com/package/@klarkxy/dsh-workspace-folders)

## 许可证

[SATA License 2.1](LICENSE)
