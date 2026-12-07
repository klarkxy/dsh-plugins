## 改动

## 测试

- [ ] 相关包的 typecheck / test / build，或 `pnpm check`
- [ ] 改了验收脚本时跑过 `pnpm test:acceptance`

## 用户可见界面

- 如涉及明显界面或交互改动，可附截图、GIF 或隔离 `dsh web` 验收说明（临时产物不提交进分支）：

## 文档

- [ ] 有界面的插件：双语 README 在概述后带真实演示图（`docs/demo-assets` 分支绝对地址，或包外 `screenshots/`、`docs/` 相对路径；图片不进 npm 包）
- [ ] 收录进站点目录或改动简介时：已同步 `site/catalog.json` 并运行 `pnpm release:docs` 更新根 README

## 发布

- [ ] 未改插件版本，未手动发布

---

## Change

## Tests

- [ ] Typecheck / test / build for the packages touched, or `pnpm check`
- [ ] `pnpm test:acceptance` when the acceptance runner changed

## User-visible interface

- If this PR makes noticeable UI or interaction changes, attach screenshots, a GIF, or isolated `dsh web` verification notes (keep capture files off the branch):

## Documentation

- [ ] Plugins with an interface: both READMEs show a real demo image after the overview (absolute `docs/demo-assets` URL, or a relative `screenshots/` / `docs/` path kept out of the npm package)
- [ ] Catalog-listed plugins or summary changes: `site/catalog.json` is updated and `pnpm release:docs` was run to sync the root READMEs

## Release

- [ ] No plugin version bump and no manual publish
