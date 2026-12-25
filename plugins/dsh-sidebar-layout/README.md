# 侧栏布局

<!-- release-state-note -->

简体中文 / [English](README.en.md)

在**常规**、**抽屉**与**正文**三种右侧栏布局间一键切换，并提供 `open_sidebar` 工具让智能体直接在侧栏打开工作区文件或网页预览。

![右键右侧面板标签页在常规、抽屉（点击遮罩收起）与正文（IDE 式布局）之间切换](docs/demo.gif)

## 三种布局对比

| 常规（Push） | 抽屉（Drawer） | 正文（Body） |
| --- | --- | --- |
| ![常规布局：右侧面板展开时挤压对话区域](docs/mode-push.png) | ![抽屉布局：右侧面板悬浮覆盖对话，点击遮罩即可收起](docs/mode-drawer.png) | ![正文布局：面板移入中间列作为正文，对话移到右侧](docs/mode-body.png) |
| 宿主默认，展开面板时挤压对话列 | 面板悬浮覆盖对话，点击遮罩收起 | IDE 式主副列互换，手柄调节对话宽度 |

## 切换方式与能力

| 入口 | 说明 |
| --- | --- |
| **标签页右键菜单** | 右键右侧面板任一标签页，在底部「侧栏布局」分组直接选择常规 / 抽屉 / 正文 |
| **设置项** | 在 **设置 → 通用 → 侧栏布局** 下拉切换，与菜单和快捷键共用同一状态 |
| **快捷键** | `Ctrl/Cmd + Alt + Shift + B` 循环切换（网页版 Linux 可在快捷键设置中自行绑定） |
| **`open_sidebar` 工具** | 智能体可在右侧栏直接打开工作区文件（支持行号与浮动窗口）或网页；历史卡片支持一键重开 |

## 下载量

[![npm 每日下载量趋势](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-sidebar-layout.svg)](https://www.npmjs.com/package/@klarkxy/dsh-sidebar-layout)

## 安装

```sh
dsh plugin --profile web add @klarkxy/dsh-sidebar-layout
```

把 `web` 换成你的 profile 名，DSH 提示时重启 profile。

## 使用

1. 打开右侧栏，右键任一标签页选择 **常规 / 抽屉 / 正文**（收起时选抽屉或正文会自动展开）。
2. 在抽屉模式下点击对话区暗色遮罩即可收起；在正文模式下拖拽分隔手柄可调整右侧对话宽度。
3. 当智能体调用 `open_sidebar` 打开报告、网页或代码文件后，随时可展开对应工具卡片点击 **在侧栏中打开** 重开。

## 主要限制

- 全屏模式不受影响，三种布局均保持宿主原生全屏行为。
- 窗口过窄不足以容纳面板轨道时，宿主在抽屉模式下仍会自动收起面板。
- 沙箱 `/tmp` 临时文件无法直接预览，智能体需先将产物保存到工作区目录再调用 `open_sidebar`。
- 与 `dsh-better-sidebar` 兼容；选择保存在当前浏览器，停用或卸载即恢复原生常规模式。

## 许可证

[SATA License 2.1](LICENSE)
