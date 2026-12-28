import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { JSDOM } from "jsdom";
import { extractGifPosterPng, posterPathFor } from "./gif-poster.mjs";
import { overlayLocalDocs } from "./local.mjs";
import { derive, extractSvgDesc, marketIndex, renderReadme, renderSite, validateCatalog } from "./render.mjs";

const catalog = JSON.parse(readFileSync(new URL("./catalog.json", import.meta.url), "utf8"));

const ctx = {
  repository: "https://github.com/klarkxy/dsh-editor",
  directory: "packages/dsh-memory",
  readmePath: "README.md",
  assetPages: { "docs/shot.png": "../../assets/packages/memory/docs/shot.png", "docs/logo.png": "../../assets/packages/memory/docs/logo.png" },
  readmePages: { "packages/dsh-memory/docs/README.zh-CN.md": "../../plugins/memory/", "packages/dsh-memory/README.md": "./" },
  packagePages: { "@klarkxy/dsh-zhihu": "../zhihu/" },
};

test("README rendering drops the title and language switch, and rewrites links", () => {
  const { html, toc } = renderReadme(
    [
      "# @klarkxy/dsh-sample",
      "",
      "[简体中文](docs/README.zh-CN.md)",
      "",
      "Needs [Zhihu](https://www.npmjs.com/package/@klarkxy/dsh-zhihu) and [design](../../docs/design.md#limits).",
      "",
      "![shot](docs/shot.png) ![outside](../../assets/x.png)",
      "",
      "## Install",
      "## Install",
      "## Use `it`",
      "",
      "| a | b |",
      "| - | - |",
      "| 1 | 2 |",
    ].join("\n"),
    ctx,
  );
  assert.doesNotMatch(html, /<h1|简体中文/);
  assert.match(html, /href="\.\.\/zhihu\/"/);
  assert.match(html, /href="https:\/\/github\.com\/klarkxy\/dsh-editor\/blob\/HEAD\/docs\/design\.md#limits"/);
  assert.match(html, /src="\.\.\/\.\.\/assets\/packages\/memory\/docs\/shot\.png"/);
  assert.match(html, /src="https:\/\/raw\.githubusercontent\.com\/klarkxy\/dsh-editor\/HEAD\/assets\/x\.png"/);
  assert.match(html, /<div class="table-wrap"><table>/);
  assert.deepEqual(toc.map((h) => h.id), ["install", "install-1", "use-it"]);
});

test("README rendering strips zh-default and en-alternate language switchers", () => {
  const postCtx = {
    ...ctx,
    readmePages: {
      "packages/dsh-memory/README.md": "../../plugins/memory/",
      "packages/dsh-memory/README.en.md": "../../en/plugins/memory/",
    },
  };
  const zh = renderReadme(
    "# 插件\n\n<!-- release-state-note -->\n\n简体中文 / [English](README.en.md)\n\n## 用法\n\n正文。",
    { ...postCtx, readmePath: "README.md" },
  );
  assert.doesNotMatch(zh.html, /简体中文|English|README\.en\.md/);
  assert.match(zh.html, /正文。/);

  const en = renderReadme(
    "# Plugin\n\n<!-- release-state-note -->\n\n[简体中文](README.md) / English\n\n## Usage\n\nBody.",
    { ...postCtx, readmePath: "README.en.md" },
  );
  assert.doesNotMatch(en.html, /简体中文|English|README\.md/);
  assert.match(en.html, /Body\./);
});

test("README rendering never passes raw HTML or unsafe URLs through", () => {
  const { html } = renderReadme(
    [
      '<p align="center"><img src="docs/logo.png" alt="Logo" onerror="alert(1)"></p>',
      "",
      "<script>alert(1)</script>",
      "",
      "Inline <b onclick=x>bold</b> [bad](javascript:alert(1)) ![x](data:image/svg+xml,evil)",
      "",
      "```html",
      "<script>ok</script>",
      "```",
    ].join("\n"),
    ctx,
  );
  assert.doesNotMatch(html, /<script|onerror|onclick|javascript:|data:image/);
  assert.match(html, /<img src="\.\.\/\.\.\/assets\/packages\/memory\/docs\/logo\.png" alt="Logo"/);
  assert.match(html, /&lt;script&gt;ok&lt;\/script&gt;/);
});

test("catalog validation rejects duplicates and missing translations", () => {
  validateCatalog(catalog);
  const broken = structuredClone(catalog);
  broken.plugins[1].slug = broken.plugins[0].slug;
  delete broken.plugins[2].summary.en;
  assert.throws(() => validateCatalog(broken), /duplicate slug[\s\S]*missing summary\.en/);
});

test("the Git market index stays aligned with the catalog", () => {
  const market = JSON.parse(readFileSync(new URL("../index.json", import.meta.url), "utf8"));
  assert.equal(market.format, 1);
  assert.deepEqual(market.plugins.map((p) => p.name), catalog.plugins.filter((p) => p.kind !== "service").map((p) => p.package));
  for (const entry of market.plugins) {
    const plugin = catalog.plugins.find((p) => p.package === entry.name);
    assert.deepEqual(entry.title, plugin.title);
    assert.deepEqual(entry.description, plugin.summary);
    assert.equal(entry.metadata.category, plugin.category);
    assert.deepEqual(entry.repository, { url: plugin.repository, ...(plugin.directory ? { directory: plugin.directory } : {}) });
    assert.ok(entry.versions.length > 0);
    for (const version of entry.versions) {
      assert.equal(version.source.type, "npm");
      assert.ok(Number.isInteger(version.publishTimestamp) && version.publishTimestamp >= 0);
    }
  }
});

function fixture() {
  const data = {};
  for (const [i, p] of catalog.plugins.entries()) {
    const deps = p.package === "@klarkxy/dsh-zhihu" ? { "@klarkxy/dsh-model-picker": "^0.1.0" } : {};
    const runtimeDeps = p.package === "@klarkxy/dsh-dev-index" ? { "@klarkxy/dsh-plugin-kit": "0.3.4" } : {};
    data[p.package] = {
      name: p.package,
      version: `0.1.${i}`,
      created: "2026-01-01T00:00:00.000Z",
      modified: `2026-02-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
      versions: [{ version: `0.1.${i}`, date: `2026-02-${String(i + 1).padStart(2, "0")}T00:00:00.000Z` }],
      manifest: {
        license: "SEE LICENSE IN LICENSE",
        engines: { dsh: "0.1.7-rc.2" },
        dependencies: runtimeDeps,
        peerDependencies: deps,
        keywords: [p.slug],
        ...(p.kind === "service" ? {} : { dsh: { bundle: { patch: "./cordis.patch.yml" } } }),
      },
      files: ["/LICENSE", "/README.md"],
      readme: { en: { path: p.readme.en, text: `# ${p.package}\n\nSee [zh](${p.readme.zh}).\n\n## Usage\n\nText.` } },
      icon: i === 0 ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : undefined,
    };
  }
  return data;
}

test("install commands cover the plugin and its required peers; dependencies come along", () => {
  const data = fixture();
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });
  for (const p of catalog.plugins) {
    assert.ok(files.has(`plugins/${p.slug}/index.html`), p.slug);
    assert.ok(files.has(`en/plugins/${p.slug}/index.html`), p.slug);
    assert.ok(files.has(`assets/icons/${p.slug}.svg`), p.slug);
  }
  // A required peer from the catalog is not installed for us, so it keeps its own command.
  const zhihu = files.get("plugins/zhihu/index.html");
  const dep = zhihu.indexOf("add @klarkxy/dsh-model-picker");
  assert.ok(dep > 0 && dep < zhihu.indexOf("add @klarkxy/dsh-zhihu"));
  assert.match(zhihu, /这个插件需要先装/);
  assert.match(zhihu, /这个包没有中文 README/);
  assert.match(files.get("plugins/model-picker/index.html"), /被依赖/);

  // A plain dependency is installed by `pnpm add`, so only the plugin itself is spelled out.
  const docs = files.get("plugins/dev-index/index.html");
  assert.match(docs, /dsh plugin --profile web add @klarkxy\/dsh-dev-index/);
  assert.doesNotMatch(docs, /add @klarkxy\/dsh-plugin-kit/);
  assert.match(docs, /这个插件依赖 <a href="[^"]*">插件共享库<\/a>，安装时会自动一起装上/);
  assert.match(files.get("en/plugins/dev-index/index.html"), /they are installed with it automatically/);

  const optionalPeer = "@klarkxy/dsh-plugin-kit";
  data["@klarkxy/dsh-dev-index"].manifest = {
    ...data["@klarkxy/dsh-dev-index"].manifest,
    dependencies: {},
    peerDependencies: { [optionalPeer]: ">=0.1.0" },
    peerDependenciesMeta: { [optionalPeer]: { optional: true } },
  };
  const optionalPage = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" }).get("plugins/dev-index/index.html");
  assert.doesNotMatch(optionalPage, /add @klarkxy\/dsh-plugin-kit/);
  assert.doesNotMatch(optionalPage, /自动一起装上/);

  const json = JSON.parse(files.get("plugins.json"));
  assert.equal(json.plugins.length, catalog.plugins.length);
  const market = JSON.parse(files.get("index.json"));
  assert.equal(market.format, 1);
  assert.equal(market.title.en, "klarkxy's DSH plugins");
  assert.deepEqual(market.plugins.map((p) => p.name), catalog.plugins.filter((p) => p.kind !== "service").map((p) => p.package));
  const zhihuMarket = market.plugins.find((p) => p.name === "@klarkxy/dsh-zhihu");
  assert.equal(zhihuMarket.metadata.category, "models");
  assert.deepEqual(zhihuMarket.metadata.keywords, ["zhihu"]);
  assert.equal(zhihuMarket.versions[0].publishTimestamp, Math.floor(Date.parse(data["@klarkxy/dsh-zhihu"].modified) / 1000));
  assert.equal(zhihuMarket.versions[0].engines.dsh, "0.1.7-rc.2");
  assert.equal(zhihuMarket.repository.directory, "plugins/dsh-zhihu");
  assert.deepEqual(Object.keys(market.metadata.categories).sort(), [...new Set(market.plugins.map((p) => p.metadata.category))].sort());
  data["@klarkxy/dsh-zhihu"].versions.push({ version: "0.0.1", date: "not-a-date" });
  assert.deepEqual(
    JSON.parse(marketIndex({ catalog, plugins: derive(catalog, data) }))
      .plugins.find((p) => p.name === "@klarkxy/dsh-zhihu").versions.map((v) => v.version),
    [zhihuMarket.versions[0].version],
  );
  data["@klarkxy/dsh-zhihu"].versions.unshift({ version: "9.9.9", date: "2026-03-01T00:00:00.000Z" });
  const historical = JSON.parse(marketIndex({ catalog, plugins: derive(catalog, data) }))
    .plugins.find((p) => p.name === "@klarkxy/dsh-zhihu");
  assert.deepEqual(historical.versions.map((v) => v.version), [zhihuMarket.versions[0].version]);
  assert.equal(historical.versions.some((v) => v.version === "9.9.9"), false);
  assert.deepEqual(json.plugins.find((p) => p.slug === "zhihu").dependsOn, ["@klarkxy/dsh-model-picker"]);
  assert.deepEqual(json.plugins.find((p) => p.slug === "dev-index").dependsOn, ["@klarkxy/dsh-plugin-kit"]);
  assert.deepEqual(json.plugins.find((p) => p.slug === "dev-index").install, ["dsh plugin --profile web add @klarkxy/dsh-dev-index"]);
  assert.match(files.get("404.html"), /areas/);
  assert.match(files.get("llms.txt"), /index\.json/);

  // Home chrome: category nav with counts, stats, market URL, prerequisite note, and a link to the timeline.
  const home = files.get("index.html");
  assert.match(home, /class="catnav"/);
  assert.match(home, /class="hero-market"/);
  assert.match(home, /自定义插件市场/);
  assert.match(files.get("en/index.html"), /Custom Plugin Market/);
  assert.match(home, /data-category="workflow"/);
  assert.match(home, /hero-stats/);
  assert.match(home, /href="changelog\/"/);

  // Changelog pages exist in both languages and list every fixture version.
  for (const langPrefix of ["", "en/"]) {
    const page = files.get(`${langPrefix}changelog/index.html`);
    assert.ok(page, `${langPrefix}changelog`);
    for (const [i, p] of catalog.plugins.entries()) assert.match(page, new RegExp(`>${p.title[langPrefix ? "en" : "zh"]}</a><span class="ver">0\\.1\\.${i}<`));
  }

  // Assets written by build.mjs, not render.mjs.
  const known = new Set([...files.keys(), "assets/site.css", "assets/site.js"]);
  const missing = [];
  for (const [path, content] of files) {
    if (!path.endsWith(".html") || path === "404.html") continue;
    for (const [, url] of content.matchAll(/(?:href|src)="([^"#?]*)[^"]*"/g)) {
      if (!url || /^[a-z]+:/i.test(url)) continue;
      let target = posix.normalize(posix.join(posix.dirname(path), url));
      if (url.endsWith("/") || target === ".") target = posix.join(target, "index.html");
      if (!known.has(target)) missing.push(`${path} -> ${url}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("both languages serve package images and licenses from relative local assets", () => {
  const data = fixture();
  const item = catalog.plugins.find(plugin => plugin.slug === "zhihu");
  const pkg = data[item.package];
  pkg.assets = { "docs/a b.png": Buffer.from([0, 255, 127]).toString("base64"), LICENSE: Buffer.from("Published license").toString("base64") };
  pkg.readme.en = { path: "README.md", text: "# Zhihu\n\n## Usage\n\n![Example](docs/a%20b.png)\n\n[License](LICENSE#terms)" };
  const options = { generatedAt: "2026-10-01T00:00:00.000Z" };
  const files = renderSite(catalog, data, options);
  for (const [lang, root] of [["", "../../"], ["en/", "../../../"]]) {
    const html = files.get(`${lang}plugins/zhihu/index.html`);
    assert.ok(html.includes(`src="${root}assets/packages/zhihu/docs/a%20b.png"`));
    assert.ok(html.includes(`href="${root}assets/packages/zhihu/LICENSE#terms"`));
    assert.ok(html.includes(`href="${root}assets/packages/zhihu/LICENSE"`));
    assert.doesNotMatch(html, /jsdelivr/);
  }
  assert.deepEqual(files.get("assets/packages/zhihu/docs/a b.png"), Buffer.from([0, 255, 127]));
  assert.equal(files.get("assets/packages/zhihu/LICENSE").toString(), "Published license");
  // Standard SPDX license IDs (e.g. Apache-2.0) also link to assetPages.LICENSE when shipped.
  const deepViewPkg = data["@klarkxy/dsh-deep-view"];
  deepViewPkg.manifest = { ...deepViewPkg.manifest, license: "Apache-2.0" };
  deepViewPkg.assets = { LICENSE: Buffer.from("Apache License 2.0").toString("base64") };
  const spdxFiles = renderSite(catalog, data, options);
  assert.ok(spdxFiles.get("plugins/deep-view/index.html").includes('<a href="../../assets/packages/deep-view/LICENSE">Apache-2.0</a>'));
  assert.ok(spdxFiles.get("en/plugins/deep-view/index.html").includes('<a href="../../../assets/packages/deep-view/LICENSE">Apache-2.0</a>'));
  assert.equal(spdxFiles.get("assets/packages/deep-view/LICENSE").toString(), "Apache License 2.0");

  pkg.assets["../escape.png"] = "AA==";
  assert.throws(() => renderSite(catalog, data, options), /Unsafe package asset path/);
});

test("detail pages strip language switchers for both post-flip and pre-flip tarballs", () => {
  const data = fixture();
  const gitCommit = data["@klarkxy/dsh-git-commit"];
  gitCommit.readme = {
    zh: { path: "README.md", text: "# Git 提交\n\n<!-- release-state-note -->\n\n简体中文 / [English](README.en.md)\n\n## 用法\n\n中文用法说明。" },
    en: { path: "README.en.md", text: "# Git Commit\n\n<!-- release-state-note -->\n\n[简体中文](README.md) / English\n\n## Usage\n\nUsage guide body." },
  };
  const zhihu = data["@klarkxy/dsh-zhihu"];
  zhihu.readme = {
    zh: { path: "docs/README.zh-CN.md", text: "# 知乎\n\n[English](../README.md)\n\n## 用法\n\n旧版中文用法。" },
    en: { path: "README.md", text: "# Zhihu\n\n[简体中文](docs/README.zh-CN.md)\n\n## Usage\n\nLegacy usage body." },
  };
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });
  const body = (html) => {
    const start = html.indexOf('<article class="readme"');
    return html.slice(start, html.indexOf("</article>", start));
  };
  for (const [slug, zhNeedle, enNeedle] of [
    ["git-commit", "中文用法说明", "Usage guide body"],
    ["zhihu", "旧版中文用法", "Legacy usage body"],
  ]) {
    const zhBody = body(files.get(`plugins/${slug}/index.html`));
    const enBody = body(files.get(`en/plugins/${slug}/index.html`));
    assert.match(zhBody, new RegExp(zhNeedle));
    assert.match(enBody, new RegExp(enNeedle));
    assert.doesNotMatch(zhBody, /简体中文|English|README\./);
    assert.doesNotMatch(enBody, /简体中文|English|README\./);
  }
});

test("stripSiteChrome strips redundant chrome blocks while keeping special cases", () => {
  const stripCtx = {
    ...ctx,
    readmePages: {
      ...ctx.readmePages,
      "packages/dsh-memory/README.en.md": "../../en/plugins/memory/",
    },
  };
  const full = renderReadme(
    [
      "# 插件",
      "",
      "<!-- release-state-note -->",
      "",
      "简体中文 / [English](README.en.md)",
      "",
      "定位简介。",
      "",
      "## 演示",
      "",
      "![demo](docs/shot.png)",
      "",
      "## 安装",
      "",
      "```sh\ndsh plugin --profile web add @klarkxy/dsh-sample\n```",
      "",
      "## 从 GitHub 安装",
      "",
      "特殊安装步骤。",
      "",
      "## 使用",
      "",
      "使用说明。",
      "",
      "## 署名",
      "",
      "致谢 [NOTICE](NOTICE)。",
      "",
      "## 许可证",
      "",
      "[SATA License 2.1](LICENSE)",
    ].join("\n"),
    { ...stripCtx, stripSiteChrome: true },
  );
  assert.doesNotMatch(full.html, /定位简介|dsh-sample|SATA License/);
  assert.match(full.html, /<img[^>]+docs\/shot\.png/);
  assert.doesNotMatch(full.html, /id="演示"/);
  assert.match(full.html, /从 GitHub 安装/);
  assert.match(full.html, /使用说明/);
  assert.match(full.html, /署名/);
  assert.deepEqual(full.toc.map((h) => h.text), ["从 GitHub 安装", "使用", "署名"]);

  // Sole paragraph (shared library style) is kept, even with a Downloads chart section.
  const sole = renderReadme("# Kit\n\n<!-- release-state-note -->\n\nShared runtime helpers.\n\n## License\n\n[SATA](LICENSE)", { ...ctx, stripSiteChrome: true });
  assert.match(sole.html, /Shared runtime helpers/);
  assert.doesNotMatch(sole.html, /License/);

  const soleWithChart = renderReadme(
    "# Kit\n\nShared runtime helpers.\n\n## Downloads\n\n[![chart](https://example.com/a.svg)](https://www.npmjs.com/package/@klarkxy/dsh-kit)\n\n## License\n\n[SATA](LICENSE)",
    { ...ctx, stripSiteChrome: true },
  );
  assert.match(soleWithChart.html, /Shared runtime helpers/);
  assert.match(soleWithChart.html, /Downloads/);
  assert.doesNotMatch(soleWithChart.html, /License/);

  // Lead ending in colon / introducing a list is kept.
  const listIntro = renderReadme("# Sidebar\n\nSwitch between modes:\n\n- Push\n- Drawer\n\n## Install\n\nSkip.", { ...ctx, stripSiteChrome: true });
  assert.match(listIntro.html, /Switch between modes/);
  assert.match(listIntro.html, /Drawer/);
  assert.doesNotMatch(listIntro.html, /Skip/);

  // Second background paragraph is kept after lead summary is stripped; License mentioning NOTICE is kept.
  const multi = renderReadme("# Prompt\n\nSummary.\n\nBackground context.\n\n## Usage\n\nBody.\n\n## License\n\nApache 2.0. See [NOTICE](NOTICE).", { ...ctx, stripSiteChrome: true });
  assert.doesNotMatch(multi.html, /Summary/);
  assert.match(multi.html, /Background context/);
  assert.match(multi.html, /Apache 2\.0/);

  // Leading image paragraph without a heading is preserved.
  const leadImg = renderReadme("# Font\n\nSummary.\n\n![preview](docs/shot.png)\n\n## Usage\n\nPick fonts.", { ...ctx, stripSiteChrome: true });
  assert.doesNotMatch(leadImg.html, /Summary/);
  assert.match(leadImg.html, /docs\/shot\.png/);
});

test("overlayLocalDocs overlays in-repo READMEs, referenced assets, and legal files safely", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dsh-site-local-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outside = join(root, "outside");
  mkdirSync(join(outside), { recursive: true });
  writeFileSync(join(outside, "secret.png"), "secret");

  const repo = join(root, "repo");
  const pkgDir = join(repo, "plugins", "dsh-alpha");
  mkdirSync(join(pkgDir, "screenshots"), { recursive: true });
  mkdirSync(join(pkgDir, "docs"), { recursive: true });
  writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "@klarkxy/dsh-alpha" }));
  writeFileSync(join(pkgDir, "LICENSE"), "Local license");
  writeFileSync(join(pkgDir, "NOTICE.md"), "Local notice");
  writeFileSync(join(pkgDir, "screenshots", "zh.png"), Buffer.from([1, 2, 3]));
  writeFileSync(join(pkgDir, "screenshots", "unused.mp4"), Buffer.from([4, 5, 6]));
  writeFileSync(join(pkgDir, "docs", "en.png"), Buffer.from([7, 8, 9]));
  writeFileSync(
    join(pkgDir, "README.md"),
    "# Alpha\n\nLocal zh.\n\n![zh](screenshots/zh.png)\n\n![escape](../../../outside/secret.png)\n\n[Notice](NOTICE.md)\n",
  );
  writeFileSync(join(pkgDir, "README.en.md"), "# Alpha\n\nLocal en.\n\n![en](docs/en.png)\n");

  const miniCatalog = {
    source: "https://github.com/klarkxy/dsh-plugins",
    plugins: [
      {
        slug: "alpha",
        package: "@klarkxy/dsh-alpha",
        readme: { zh: "README.md", en: "README.en.md" },
        repository: "https://github.com/klarkxy/dsh-plugins",
        directory: "plugins/dsh-alpha",
      },
      {
        slug: "external",
        package: "@other/dsh-external",
        readme: { zh: "README.md", en: "README.en.md" },
        repository: "https://github.com/other/repo",
        directory: "plugins/dsh-alpha",
      },
    ],
  };
  const pkgData = {
    "@klarkxy/dsh-alpha": { readme: { zh: { path: "README.md", text: "Old" } }, files: [], assets: {} },
    "@other/dsh-external": { readme: { zh: { path: "README.md", text: "Remote" } }, files: [], assets: {} },
  };
  overlayLocalDocs(miniCatalog, pkgData, repo);

  const alpha = pkgData["@klarkxy/dsh-alpha"];
  assert.match(alpha.readme.zh.text, /Local zh/);
  assert.match(alpha.readme.en.text, /Local en/);
  assert.deepEqual(Buffer.from(alpha.assets["screenshots/zh.png"], "base64"), Buffer.from([1, 2, 3]));
  assert.deepEqual(Buffer.from(alpha.assets["docs/en.png"], "base64"), Buffer.from([7, 8, 9]));
  assert.equal(Buffer.from(alpha.assets.LICENSE, "base64").toString(), "Local license");
  assert.equal(Buffer.from(alpha.assets["NOTICE.md"], "base64").toString(), "Local notice");
  assert.equal(alpha.assets["screenshots/unused.mp4"], undefined);
  assert.ok(!Object.keys(alpha.assets).some((k) => k.includes("secret.png")));
  assert.ok(alpha.files.includes("/screenshots/zh.png"));
  assert.equal(pkgData["@other/dsh-external"].readme.zh.text, "Remote");
});

test("real workspace READMEs render cleanly with local overlay and stripSiteChrome", () => {
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));
  const data = fixture();
  overlayLocalDocs(catalog, data, repoRoot);
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });
  const known = new Set([...files.keys(), "assets/site.css", "assets/site.js"]);
  const missing = [];

  for (const p of catalog.plugins) {
    for (const langPrefix of ["", "en/"]) {
      const pagePath = `${langPrefix}plugins/${p.slug}/index.html`;
      const html = files.get(pagePath);
      assert.ok(html, pagePath);
      assert.doesNotMatch(html, /class="readme-note"/, `${pagePath} has local translation`);
      const articleStart = html.indexOf('<article class="readme"');
      const article = html.slice(articleStart, html.indexOf("</article>", articleStart));
      assert.match(article, /<(?:p|ul|ol|table|img)\b/, `${pagePath} renders non-empty README body`);
      assert.ok(!article.includes(`dsh plugin --profile web add ${p.package}`), `${pagePath} strips standard install command`);
    }
  }
  for (const [path, content] of files) {
    if (!path.endsWith(".html") || path === "404.html") continue;
    for (const [, url] of content.matchAll(/(?:href|src)="([^"#?]*)[^"]*"/g)) {
      if (!url || /^[a-z]+:/i.test(url)) continue;
      let target = posix.normalize(posix.join(posix.dirname(path), url));
      if (url.endsWith("/") || target === ".") target = posix.join(target, "index.html");
      if (!known.has(target)) missing.push(`${path} -> ${url}`);
    }
  }
  assert.match(files.get("plugins/plugin-kit/index.html"), /共享能力|支撑库/);
  assert.match(files.get("en/plugins/model-route/index.html"), /provider, model, and reasoning-effort settings/);
  // Plugin-specific update, reload, and activation notes survive stripSiteChrome on real READMEs.
  const articleHtml = (page) => {
    const html = files.get(page);
    const start = html.indexOf('<article class="readme"');
    return html.slice(start, html.indexOf("</article>", start));
  };
  assert.match(articleHtml("plugins/deep-view/index.html"), /刷新页面.*Host 与 Web Client/);
  assert.match(articleHtml("en/plugins/deep-view/index.html"), /reload the page.*Host and Web Client/);
  assert.deepEqual(missing, []);

  // Verify real dsh-deep-view LICENSE overlay with its published Apache-2.0 SPDX license.
  data["@klarkxy/dsh-deep-view"].manifest = { ...data["@klarkxy/dsh-deep-view"].manifest, license: "Apache-2.0" };
  const spdxRendered = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });
  assert.ok(spdxRendered.get("plugins/deep-view/index.html").includes('<a href="../../assets/packages/deep-view/LICENSE">Apache-2.0</a>'));
  assert.ok(spdxRendered.get("en/plugins/deep-view/index.html").includes('<a href="../../../assets/packages/deep-view/LICENSE">Apache-2.0</a>'));
});

test("templates expose localized nav labels, distinct copy labels, scrollable regions, and fallback lang", () => {
  const data = fixture();
  // Give zhihu an English-only README with a table and code block, and deep-view a Chinese-only README.
  data["@klarkxy/dsh-zhihu"].readme = {
    en: {
      path: "README.md",
      text: "# Zhihu\n\n## Usage\n\n| Col A | Col B |\n| - | - |\n| 1 | 2 |\n\n```sh\necho hi\n```",
    },
  };
  data["@klarkxy/dsh-deep-view"].readme = {
    zh: {
      path: "README.md",
      text: "# 深度查看\n\n## 用法\n\n中文说明。",
    },
  };

  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });

  // Home pages: localized masthead nav, no unconditional tabindex/region on hero terminal, and unique copy button aria-labels.
  for (const [lang, prefix, siteNav, installLabel] of [
    ["zh", "", "主导航", "安装"],
    ["en", "en/", "Site navigation", "Install"],
  ]) {
    const home = files.get(`${prefix}index.html`);
    assert.match(home, new RegExp(`<nav class="masthead-nav" aria-label="${siteNav}">`));
    assert.match(home, new RegExp(`<pre class="terminal hero-terminal" aria-label="${installLabel}">`));
    const dom = new JSDOM(home);
    try {
      const cardButtons = [...dom.window.document.querySelectorAll(".row-meta button.copy")];
      assert.equal(cardButtons.length, catalog.plugins.length);
      const labels = cardButtons.map((b) => b.getAttribute("aria-label"));
      assert.ok(labels.every(Boolean), `${lang} home copy buttons must have aria-label`);
      assert.equal(new Set(labels).size, labels.length, `${lang} home copy button aria-labels must be unique`);
      for (const b of cardButtons) {
        assert.ok(b.getAttribute("aria-label").startsWith(b.textContent), `${lang} home copy aria-label must start with visible label`);
      }
    } finally {
      dom.window.close();
    }
  }

  // Detail pages: localized breadcrumbs, Label in Name on install button, code-wrap, no duplicate table-wrap region, fallback lang.
  const zhDetail = files.get("plugins/zhihu/index.html");
  assert.match(zhDetail, /<nav class="crumbs" aria-label="当前位置">/);
  assert.match(zhDetail, /<pre class="terminal"><span class="prompt"/);
  assert.match(zhDetail, /<button type="button" class="copy primary"[^>]+aria-label="复制安装命令：知乎">复制安装命令<\/button>/);
  assert.match(zhDetail, /<div class="table-wrap"><table>/);
  assert.match(zhDetail, /<div class="code-wrap"><pre><code class="language-sh">echo hi<\/code><\/pre><\/div>/);
  assert.match(zhDetail, /<p class="readme-note">这个包没有中文 README，下面是英文原文。<\/p>\n<div lang="en">/);

  const enDetail = files.get("en/plugins/deep-view/index.html");
  assert.match(enDetail, /<nav class="crumbs" aria-label="Breadcrumb">/);
  assert.match(enDetail, /<pre class="terminal"><span class="prompt"/);
  assert.match(enDetail, /<button type="button" class="copy primary"[^>]+aria-label="Copy install command for Deep View intelligent UI">Copy install command<\/button>/);
  assert.match(enDetail, /<p class="readme-note">This package has no English README; the Chinese original follows\.<\/p>\n<div lang="zh-CN">/);
});

test("site.js queues rapid copy announcements, scopes README headings, respects fallback lang, and toggles overflow tabindex", async () => {
  const siteJs = readFileSync(new URL("./assets/site.js", import.meta.url), "utf8");
  const data = fixture();
  data["@klarkxy/dsh-zhihu"].readme = {
    en: {
      path: "README.md",
      text: [
        "# Zhihu",
        "",
        "```sh",
        "echo intro",
        "```",
        "",
        "## Setup",
        "",
        "```sh",
        "echo step1",
        "```",
        "",
        "> ### Note",
        ">",
        "> Quoted heading must not leak outside blockquote.",
        "",
        "```sh",
        "echo step2",
        "```",
        "",
        "## About title",
        "",
        "```sh",
        "echo about",
        "```",
        "",
        "## Section A",
        "",
        "### Config",
        "",
        "```json",
        '{"a":1}',
        "```",
        "",
        "## Section B",
        "",
        "### Config",
        "",
        "```json",
        '{"b":2}',
        "```",
        "",
        "## Examples",
        "",
        "```sh",
        "echo ex1",
        "```",
        "",
        "## Examples",
        "",
        "```sh",
        "echo ex2",
        "```",
        "",
        "| Col A | Col B |",
        "| - | - |",
        "| 1 | 2 |",
      ].join("\n"),
    },
  };
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });

  // 1. Test home page: live region attributes, rapid queued copy announcements, and Ctrl+K / Meta+K vs bare '/'.
  {
    const dom = new JSDOM(files.get("en/index.html"), { runScripts: "outside-only", url: "https://example.test/en/" });
    const { window } = dom;
    const copied = [];
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: async (text) => { copied.push(text); } },
      configurable: true,
    });
    window.eval(siteJs);

    const live = window.document.querySelector('[role="status"]');
    assert.ok(live, "live region with role=status should exist");
    assert.equal(live.getAttribute("aria-live"), "polite");
    assert.equal(live.getAttribute("aria-atomic"), "true");

    const seen = [];
    const observer = new window.MutationObserver(() => {
      if (live.textContent) seen.push(live.textContent);
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });

    const buttons = [...window.document.querySelectorAll(".row-meta button.copy")];
    // Rapidly click two different buttons within 5ms (inside the old 20ms cancel window).
    buttons[0].click();
    await new Promise((r) => setTimeout(r, 5));
    buttons[1].click();
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(copied.length, 2);
    assert.equal(seen.length, 2, `both rapid copy announcements must be written, got: ${JSON.stringify(seen)}`);
    assert.match(seen[0], /^Copied:/);
    assert.match(seen[1], /^Copied:/);
    assert.notEqual(seen[0], seen[1]);

    // Clicking the same button again clears and re-writes so screen readers re-announce.
    buttons[1].click();
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(seen.length, 3);
    assert.equal(seen[2], seen[1]);
    observer.disconnect();

    const filterInput = window.document.getElementById("filter");
    assert.notEqual(window.document.activeElement, filterInput);

    // Bare '/' must NOT focus the filter input.
    window.document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    assert.notEqual(window.document.activeElement, filterInput);

    // Ctrl+K focuses the filter input.
    const ctrlK = new window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
    window.document.dispatchEvent(ctrlK);
    assert.equal(ctrlK.defaultPrevented, true);
    assert.equal(window.document.activeElement, filterInput);

    // Meta+K also focuses the filter input when focus is outside editable fields.
    filterInput.blur();
    const metaK = new window.KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true });
    window.document.dispatchEvent(metaK);
    assert.equal(metaK.defaultPrevented, true);
    assert.equal(window.document.activeElement, filterInput);

    // Non-Latin keyboard layouts (e.g. Russian 'к' on physical KeyK) still trigger Ctrl+K / Meta+K.
    filterInput.blur();
    const nonLatinCtrlK = new window.KeyboardEvent("keydown", { key: "к", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true });
    window.document.dispatchEvent(nonLatinCtrlK);
    assert.equal(nonLatinCtrlK.defaultPrevented, true);
    assert.equal(window.document.activeElement, filterInput);

    // Alternate Latin layouts (e.g. Dvorak Ctrl+T on physical KeyK) must not be hijacked.
    filterInput.blur();
    const latinOtherOnKeyK = new window.KeyboardEvent("keydown", { key: "t", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true });
    window.document.dispatchEvent(latinOtherOnKeyK);
    assert.equal(latinOtherOnKeyK.defaultPrevented, false);
    assert.notEqual(window.document.activeElement, filterInput);

    // Ctrl+K inside an editable input is ignored.
    const textarea = window.document.createElement("textarea");
    window.document.body.append(textarea);
    textarea.focus();
    const inEditable = new window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
    textarea.dispatchEvent(inEditable);
    assert.equal(inEditable.defaultPrevented, false);
    assert.equal(window.document.activeElement, textarea);
    dom.window.close();
  }

  // 2. Test English detail page: container-scoped headings, buttons outside <pre>, and dynamic overflow-only tabindex.
  {
    const dom = new JSDOM(files.get("en/plugins/zhihu/index.html"), { runScripts: "outside-only", url: "https://example.test/en/plugins/zhihu/" });
    const { window } = dom;
    window.eval(siteJs);

    const pres = [...window.document.querySelectorAll(".readme pre")];
    assert.equal(pres.length, 8);
    for (const pre of pres) {
      assert.equal(pre.querySelector("button.copy"), null, "copy button must live outside scrollable <pre>");
      assert.ok(pre.parentElement.classList.contains("code-wrap"));
      assert.equal(pre.getAttribute("tabindex"), null, "non-overflowing <pre> must not have tabindex");
    }

    const preButtons = pres.map((pre) => pre.parentElement.querySelector(":scope > button.copy")?.getAttribute("aria-label"));
    assert.deepEqual(preButtons, [
      "Copy code block 1",
      "Copy code block 1 for Setup",
      "Copy code block 2 for Setup",
      "Copy code block for About title",
      "Copy code block for Section A / Config",
      "Copy code block for Section B / Config",
      "Copy code block 1 for Examples",
      "Copy code block 2 for Examples",
    ]);
    assert.equal(new Set(preButtons).size, preButtons.length, "all README code block copy labels must be unique");

    // Simulate horizontal overflow on one <pre> and .table-wrap, then resize back.
    const tableWrap = window.document.querySelector(".table-wrap");
    assert.equal(tableWrap.getAttribute("tabindex"), null);
    let preOverflow = true;
    Object.defineProperty(pres[0], "scrollWidth", { get: () => (preOverflow ? 600 : 280), configurable: true });
    Object.defineProperty(pres[0], "clientWidth", { get: () => 280, configurable: true });
    Object.defineProperty(tableWrap, "scrollWidth", { get: () => 500, configurable: true });
    Object.defineProperty(tableWrap, "clientWidth", { get: () => 300, configurable: true });
    window.dispatchEvent(new window.Event("resize"));
    assert.equal(pres[0].getAttribute("tabindex"), "0");
    assert.equal(pres[1].getAttribute("tabindex"), null);
    assert.equal(tableWrap.getAttribute("tabindex"), "0");

    preOverflow = false;
    window.dispatchEvent(new window.Event("resize"));
    assert.equal(pres[0].getAttribute("tabindex"), null);
    dom.window.close();
  }

  // 3. Test Chinese detail page with English fallback README: injected buttons match <div lang="en"> and live region switches lang.
  {
    const dom = new JSDOM(files.get("plugins/zhihu/index.html"), { runScripts: "outside-only", url: "https://example.test/plugins/zhihu/" });
    const { window } = dom;
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: async () => {} },
      configurable: true,
    });
    window.eval(siteJs);

    const live = window.document.querySelector('[role="status"]');
    const fallbackButtons = [...window.document.querySelectorAll('.readme [lang="en"] .code-wrap > button.copy')];
    assert.equal(fallbackButtons.length, 8);
    assert.equal(fallbackButtons[1].textContent, "Copy");
    assert.equal(fallbackButtons[1].dataset.done, "Copied");
    assert.equal(fallbackButtons[1].getAttribute("aria-label"), "Copy code block 1 for Setup");

    fallbackButtons[1].click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(live.lang, "en");
    assert.equal(live.textContent, "Copied: code block 1 for Setup");

    const installBtn = window.document.querySelector(".install button.copy");
    installBtn.click();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(live.lang, "zh-CN");
    assert.equal(live.textContent, "已复制：安装命令：知乎");
    dom.window.close();
  }

  // 4. Test out-of-order concurrent copy promises on the same button: stale earlier resolution must not overwrite newer state or announcement.
  {
    const dom = new JSDOM(files.get("en/index.html"), { runScripts: "outside-only", url: "https://example.test/en/" });
    const { window } = dom;
    let call = 0;
    let resolveFirst;
    Object.defineProperty(window.navigator, "clipboard", {
      value: {
        writeText: () => {
          call++;
          if (call === 1) return new Promise((resolve) => { resolveFirst = resolve; });
          return Promise.reject(new Error("clipboard denied"));
        },
      },
      configurable: true,
    });
    window.document.execCommand = () => false;
    window.eval(siteJs);

    const live = window.document.querySelector('[role="status"]');
    const seen = [];
    const observer = new window.MutationObserver(() => {
      if (live.textContent) seen.push(live.textContent);
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });

    const btn = window.document.querySelector(".row-meta button.copy");
    // First click stays pending; second click fails immediately.
    btn.click();
    await new Promise((r) => setTimeout(r, 10));
    btn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(btn.textContent, "Copy");
    assert.equal(btn.classList.contains("done"), false);
    assert.deepEqual(seen, ["Copy failed; select the text manually"]);

    // Now the stale first click resolves: it must NOT flip the button to Copied or enqueue a stale announcement.
    resolveFirst();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(btn.textContent, "Copy");
    assert.equal(btn.classList.contains("done"), false);
    assert.deepEqual(seen, ["Copy failed; select the text manually"]);

    observer.disconnect();
    dom.window.close();
  }
});

test("GIF poster extraction, accessible GIF player markup, and page-level toolbar guardrails", () => {
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));
  const data = fixture();
  overlayLocalDocs(catalog, data, repoRoot);
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });

  // Every GIF asset in the catalog must have a valid sibling static PNG poster emitted.
  const gifAssetPaths = [...files.keys()].filter((p) => p.startsWith("assets/packages/") && p.endsWith(".gif"));
  assert.ok(gifAssetPaths.length >= 17, `expected at least 17 catalog GIF assets, got ${gifAssetPaths.length}`);
  for (const gifPath of gifAssetPaths) {
    const posterPath = posterPathFor(gifPath);
    const png = files.get(posterPath);
    assert.ok(Buffer.isBuffer(png) && png.length > 32, `missing PNG poster for ${gifPath}`);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `invalid PNG signature for ${posterPath}`);
    const direct = extractGifPosterPng(files.get(gifPath));
    assert.equal(direct.readUInt32BE(16), png.readUInt32BE(16));
    assert.equal(direct.readUInt32BE(20), png.readUInt32BE(20));
  }

  // Every rendered GIF across all HTML pages must live inside .gif-player with a reduced-motion <picture> source and toggle button.
  let totalGifFigures = 0;
  for (const [pagePath, html] of files) {
    if (!pagePath.endsWith(".html") || pagePath === "404.html") continue;
    const dom = new JSDOM(html);
    try {
      const doc = dom.window.document;
      const gifImgs = [...doc.querySelectorAll('img[src$=".gif"]')];
      for (const img of gifImgs) {
        const figure = img.closest("figure.gif-player");
        assert.ok(figure, `${pagePath}: GIF ${img.getAttribute("src")} must be wrapped in figure.gif-player`);
        const source = figure.querySelector('picture > source[media="(prefers-reduced-motion: reduce)"]');
        assert.ok(source, `${pagePath}: GIF figure must include reduced-motion <source>`);
        assert.ok(source.getAttribute("srcset")?.endsWith(".poster.png"), `${pagePath}: <source srcset> must point to .poster.png`);
        assert.equal(img.getAttribute("data-gif-src"), img.getAttribute("src"));
        assert.equal(img.getAttribute("data-poster-src"), source.getAttribute("srcset"));
        const toggle = figure.querySelector('button.gif-toggle[type="button"][aria-pressed="false"]');
        assert.ok(toggle, `${pagePath}: GIF figure must include a toggle button with aria-pressed="false"`);
        const visibleLabel = toggle.querySelector(".gif-toggle-label")?.textContent?.trim() ?? "";
        const ariaLabel = toggle.getAttribute("aria-label") ?? "";
        assert.ok(visibleLabel.length > 0 && ariaLabel.startsWith(visibleLabel), `${pagePath}: toggle aria-label must start with visible label`);
      }
      totalGifFigures += gifImgs.length;
      const toolbar = doc.querySelector(".gif-toolbar .gif-toggle-all");
      if (gifImgs.length >= 2) {
        assert.ok(toolbar, `${pagePath}: pages with 2+ GIFs must include a page-level pause-all button`);
      } else {
        assert.equal(toolbar, null, `${pagePath}: pages with fewer than 2 GIFs should not render the pause-all toolbar`);
      }
    } finally {
      dom.window.close();
    }
  }
  assert.ok(totalGifFigures >= 30, `expected at least 30 rendered GIF figures across catalog pages, got ${totalGifFigures}`);

  // Deep View renders 5 GIFs and localized pause-all toolbars in both English and Chinese.
  assert.match(files.get("en/plugins/deep-view/index.html"), /Pause all animations[\s\S]*5 animated demos on this page/);
  assert.match(files.get("plugins/deep-view/index.html"), /暂停全部动画[\s\S]*本页包含 5 个动画演示/);
});

test("all visual SVG diagrams include <title>, <desc>, passing normal-text contrast, and catalog text descriptions", () => {
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));
  const visualSvgs = [
    "docs/assets/ecosystem-en.svg",
    "docs/assets/ecosystem-zh.svg",
    ...readdirSync(join(repoRoot, "plugins")).flatMap((p) => {
      const d = join(repoRoot, "plugins", p, "docs");
      try {
        return readdirSync(d).filter((f) => f.endsWith(".svg")).map((f) => `plugins/${p}/docs/${f}`);
      } catch {
        return [];
      }
    }),
  ].sort();
  assert.ok(visualSvgs.length >= 36, `expected at least 36 visual SVG diagrams, got ${visualSvgs.length}`);

  const lum = (hex) => {
    const h = hex.replace("#", "");
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  // Known failing normal-text fills on light card surfaces must not reappear in <text> elements.
  const forbiddenLightCardTextFills = new Set(["#d97706", "#3b82f6", "#0d9488", "#059669"]);
  for (const rel of visualSvgs) {
    const xml = readFileSync(join(repoRoot, rel), "utf8");
    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(xml);
    assert.ok(titleMatch && titleMatch[1].trim().length > 0, `${rel}: missing non-empty <title>`);
    const desc = extractSvgDesc(xml);
    assert.ok(desc.length >= 40, `${rel}: missing substantive <desc>`);

    for (const m of xml.matchAll(/<text\b[^>]*fill="(#[0-9a-fA-F]{6})"[^>]*>/g)) {
      const col = m[1].toLowerCase();
      assert.equal(forbiddenLightCardTextFills.has(col), false, `${rel}: low-contrast normal-text fill ${col}`);
    }
    // Check that #ef4444 is not used as a filled badge background behind white text.
    assert.doesNotMatch(xml, /<rect\b[^>]*fill="#ef4444"[^>]*\/>\s*<text\b[^>]*fill="#ffffff"/i, `${rel}: #ffffff text on #ef4444 badge fails 4.5:1`);
    // Check that #64748b is not used for text directly after a #f1f5f9 fill rect.
    assert.doesNotMatch(xml, /<rect\b[^>]*fill="#f1f5f9"[^>]*\/>\s*<text\b[^>]*fill="#64748b"/i, `${rel}: #64748b text on #f1f5f9 fails 4.5:1`);
  }

  // Verify the replacement palette meets WCAG 2.2 AA (>= 4.5:1).
  assert.ok(contrast("#b45309", "#f8fafc") >= 4.5);
  assert.ok(contrast("#1d4ed8", "#eff6ff") >= 4.5);
  assert.ok(contrast("#0f766e", "#f1f5f9") >= 4.5);
  assert.ok(contrast("#0f766e", "#f0fdfa") >= 4.5);
  assert.ok(contrast("#047857", "#f8fafc") >= 4.5);
  assert.ok(contrast("#047857", "#ffffff") >= 4.5);
  assert.ok(contrast("#ffffff", "#dc2626") >= 4.5);
  assert.ok(contrast("#475569", "#f1f5f9") >= 4.5);

  // Verify SVG diagrams on the catalog site render collapsed <details class="diagram-desc"> disclosures.
  const data = fixture();
  overlayLocalDocs(catalog, data, repoRoot);
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });
  const enContextCleaner = files.get("en/plugins/context-cleaner/index.html");
  assert.match(enContextCleaner, /<details class="diagram-desc"><summary>Text description<\/summary><p>[\s\S]*128\.4k[\s\S]*<\/p><\/details>/);
  const zhGitCommit = files.get("plugins/git-commit/index.html");
  assert.match(zhGitCommit, /<details class="diagram-desc"><summary>图片文字说明<\/summary><p>[\s\S]*本地提交[\s\S]*<\/p><\/details>/);
});

test("no README GIF embed uses generic placeholder alt text", () => {
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));
  const readmes = [
    "README.md",
    "README.en.md",
    ...readdirSync(join(repoRoot, "plugins")).flatMap((p) =>
      ["README.md", "README.en.md"]
        .map((f) => `plugins/${p}/${f}`)
        .filter((rel) => {
          try {
            readFileSync(join(repoRoot, rel), "utf8");
            return true;
          } catch {
            return false;
          }
        }),
    ),
  ];

  const genericEn = /^(?:[\w\s-]{1,35}\s+demo|demo)$/i;
  const genericZh = /^[\p{L}\p{N}\s-]{1,14}演示$/u;
  let checked = 0;
  for (const rel of readmes) {
    const md = readFileSync(join(repoRoot, rel), "utf8");
    for (const [, alt] of md.matchAll(/!\[([^\]]*)\]\([^)]+\.gif\)/gi)) {
      checked++;
      const trimmed = alt.trim();
      assert.ok(trimmed.length >= 12, `${rel}: GIF alt text is too short: "${trimmed}"`);
      assert.equal(genericEn.test(trimmed), false, `${rel}: generic English GIF alt text: "${trimmed}"`);
      assert.equal(genericZh.test(trimmed), false, `${rel}: generic Chinese GIF alt text: "${trimmed}"`);
    }
  }
  assert.ok(checked >= 50, `expected at least 50 README GIF embeds checked, got ${checked}`);
});

test("site.js toggles per-GIF and page-level animation controls, respects reduced motion, and announces changes", async () => {
  const siteJs = readFileSync(new URL("./assets/site.js", import.meta.url), "utf8");
  const repoRoot = fileURLToPath(new URL("../", import.meta.url));
  const data = fixture();
  overlayLocalDocs(catalog, data, repoRoot);
  const files = renderSite(catalog, data, { generatedAt: "2026-03-01T00:00:00.000Z" });

  // 1. Default motion: starts playing, per-GIF toggle and Pause-all toggle swap src and announce.
  {
    const dom = new JSDOM(files.get("en/plugins/deep-view/index.html"), {
      runScripts: "outside-only",
      url: "https://example.test/en/plugins/deep-view/",
    });
    const { window } = dom;
    window.matchMedia = () => ({ matches: false });
    window.eval(siteJs);

    const live = window.document.querySelector('[role="status"]');
    const figures = [...window.document.querySelectorAll(".gif-player")];
    const toggleAll = window.document.querySelector(".gif-toggle-all");
    assert.equal(figures.length, 5);
    assert.ok(toggleAll);
    assert.equal(toggleAll.getAttribute("aria-pressed"), "false");

    const firstFig = figures[0];
    const firstImg = firstFig.querySelector("img");
    const firstBtn = firstFig.querySelector("button.gif-toggle");
    const gifSrc = firstImg.dataset.gifSrc;
    const posterSrc = firstImg.dataset.posterSrc;
    assert.equal(firstImg.getAttribute("src"), gifSrc);

    // Pause single GIF.
    firstBtn.click();
    assert.equal(firstFig.dataset.gifState, "paused");
    assert.equal(firstImg.getAttribute("src"), posterSrc);
    assert.equal(firstBtn.getAttribute("aria-pressed"), "true");
    assert.match(firstBtn.textContent, /Play animation/);
    assert.equal(toggleAll.getAttribute("aria-pressed"), "false");
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(live.textContent, "Animation paused");

    // Pause all animations.
    toggleAll.click();
    assert.equal(toggleAll.getAttribute("aria-pressed"), "true");
    assert.match(toggleAll.textContent, /Play all animations/);
    for (const fig of figures) {
      assert.equal(fig.dataset.gifState, "paused");
      assert.equal(fig.querySelector("img").getAttribute("src"), fig.querySelector("img").dataset.posterSrc);
    }
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(live.textContent, "All animations paused");

    // Resume single GIF flips Pause-all button back to aria-pressed="false".
    firstBtn.click();
    assert.equal(firstFig.dataset.gifState, "playing");
    assert.equal(firstImg.getAttribute("src"), gifSrc);
    assert.equal(firstBtn.getAttribute("aria-pressed"), "false");
    assert.equal(toggleAll.getAttribute("aria-pressed"), "false");
    assert.match(toggleAll.textContent, /Pause all animations/);
    dom.window.close();
  }

  // 2. Reduced motion: initializes paused on poster and allows opting in to play a single GIF.
  {
    const dom = new JSDOM(files.get("en/plugins/deep-view/index.html"), {
      runScripts: "outside-only",
      url: "https://example.test/en/plugins/deep-view/",
    });
    const { window } = dom;
    window.matchMedia = (q) => ({ matches: q.includes("prefers-reduced-motion: reduce") });
    window.eval(siteJs);

    const figures = [...window.document.querySelectorAll(".gif-player")];
    const toggleAll = window.document.querySelector(".gif-toggle-all");
    assert.equal(toggleAll.getAttribute("aria-pressed"), "true");
    for (const fig of figures) {
      assert.equal(fig.dataset.gifState, "paused");
      assert.equal(fig.querySelector("img").getAttribute("src"), fig.querySelector("img").dataset.posterSrc);
      assert.equal(fig.querySelector("button.gif-toggle").getAttribute("aria-pressed"), "true");
    }

    // Opt in to play the first GIF: <source> media is disabled so <picture> displays the animated GIF.
    const firstFig = figures[0];
    firstFig.querySelector("button.gif-toggle").click();
    assert.equal(firstFig.dataset.gifState, "playing");
    assert.equal(firstFig.querySelector("img").getAttribute("src"), firstFig.querySelector("img").dataset.gifSrc);
    assert.equal(firstFig.querySelector("picture > source").getAttribute("media"), "not all");
    dom.window.close();
  }
});
