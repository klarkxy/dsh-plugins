# Workspace Folders

<!-- release-state-note -->

[简体中文](README.md) / English

Attach multiple additional folders to each DeepSeek Harness workspace so every Agent conversation in that workspace can access them together.

![Open Folders from the workspace menu, add additional folders, and save](docs/demo.gif)

## How It Works

![Primary and additional folders sharing architecture](docs/architecture-en.svg)

## Install

```sh
dsh plugin --profile web add @klarkxy/dsh-workspace-folders
```

Replace `web` with your profile name, restart if prompted, and enable **Workspace Folders** in the plugin list.

## Usage

1. Open the workspace **⋯** menu in the sidebar and choose **Folders…**.
2. Review the fixed primary folder (tagged **Primary**) and any attached additional folders.
3. Click **Add folder**, browse on the DSH host or enter an absolute path, then click **Add this folder**.
4. Remove entries with **×** (files on disk stay untouched) and click **Save** (takes effect next turn).

## Limitations

- Browses and validates directories on the DSH host machine (including over remote connections); paths must exist and be accessible there.
- The primary working directory stays unchanged; commands, relative paths, and project config/skills/hooks discovery continue to follow the primary project.
- Read-only sessions remain read-only, and all other host approval and sandbox rules still apply.
- In-flight turns keep the permissions captured when they started; edits apply on the next turn (up to 64 additional folders per workspace).

## Downloads

[![Daily npm downloads trend](https://raw.githubusercontent.com/klarkxy/dsh-plugins/docs/demo-assets/downloads-workspace-folders.svg)](https://www.npmjs.com/package/@klarkxy/dsh-workspace-folders)

## License

[SATA License 2.1](LICENSE)
