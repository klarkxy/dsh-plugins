# Sidebar Layout

<!-- release-state-note -->

[简体中文](README.md) / English

Switch the DeepSeek Harness right Sidebar between **Push**, **Drawer**, and **Body** layouts, and let agents open workspace files or HTTP(S) URLs directly via `open_sidebar`.

![Switching layouts from the right-panel tab context menu: Push → Drawer (click dim mask to close) → Body (IDE swap)](docs/demo.gif)

## Three Layouts at a Glance

| Push | Drawer | Body |
| --- | --- | --- |
| ![Push layout: open panel squeezes the conversation column](docs/mode-push.png) | ![Drawer layout: floating panel over a dimmed full-width conversation](docs/mode-drawer.png) | ![Body layout: panel moves to the centre column while conversation moves right](docs/mode-body.png) |
| Native default; panel squeezes chat | Floats over full-width chat; click mask to close | IDE-style swap; handle resizes chat column |

## Controls & Capabilities

| Entry point | What it does |
| --- | --- |
| **Tab context menu** | Right-click any right-panel tab to pick Push / Drawer / Body under **Sidebar layout** |
| **Settings row** | Same global mode under **Settings → General → Sidebar layout** |
| **Shortcut** | `Ctrl/Cmd + Alt + Shift + B` cycles all three modes (bind in Shortcuts on Linux web) |
| **`open_sidebar` tool** | Agents open workspace files (with line or float placement) or URLs; click **Open in sidebar** on tool cards to reopen |

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-sidebar-layout.svg)](https://www.npmjs.com/package/@klarkxy/dsh-sidebar-layout)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-sidebar-layout
```

Replace `web` with your profile name and restart the profile when DSH prompts.

## Usage

1. Open the right Sidebar and right-click any tab to pick **Push**, **Drawer**, or **Body** (Drawer and Body auto-expand when collapsed).
2. Click the dimmed conversation mask to close Drawer mode, or drag the divider in Body mode to resize the conversation column.
3. Expand any `open_sidebar` tool card in chat and click **Open in sidebar** to reopen a file or URL anytime.

## Limitations

- Panel fullscreen mode stays native across all three layouts.
- The host still auto-collapses the panel when the viewport is too narrow for a normal track, including in Drawer mode.
- Sandbox `/tmp` files cannot be previewed directly; save deliverables inside the workspace before calling `open_sidebar`.
- Compatible with `dsh-better-sidebar`; the layout choice is stored per browser and reverts to Push when disabled.

## License

[SATA License 2.1](LICENSE)
