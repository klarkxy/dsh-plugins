// Pure rendering for the plugin site: catalog + fetched npm data -> Map<path, content>.
// No I/O here so tests can run offline against fixtures.
import { Marked } from "marked";
import { ensureGifPosters, isGifPath, posterPathFor } from "./gif-poster.mjs";

export const LANGS = ["zh", "en"];
const OFFICIAL_DOCS = "https://deepseek-harness.github.io/deepseek-harness/";
const MARKET_INDEX_URL = "https://raw.githubusercontent.com/klarkxy/dsh-plugins/main/index.json";
const CATEGORY_COLORS = { workflow: "#3c63e8", sessions: "#16877f", models: "#5b54d6", dev: "#2d6fa8" };

const T = {
  zh: {
    htmlLang: "zh-CN",
    siteTitle: "klarkxy 的 DSH 插件",
    switchLabel: "English",
    skip: "跳到正文",
    siteNav: "主导航",
    breadcrumb: "当前位置",
    heroEyebrow: "DeepSeek Harness · Plugins",
    heroTitleA: "klarkxy 的 ",
    heroTitleGrad: "DSH",
    heroTitleB: " 插件",
    heroLead: () => "已发布到 npm 的 DeepSeek Harness 插件与预设。可在终端直接安装，或把索引源加入「插件 → 发现」。",
    heroArg: "<包名>",
    heroNote: "把 web 换成你在用的 profile。装完重启 profile，插件会出现在「设置 → 插件」里。",
    marketLabel: "DSH 发现索引源",
    copyMarket: "复制索引地址",
    marketNote: "需先在 DSH 中启用实验性的「自定义插件市场」组合包，再通过「插件 → 发现 → 添加索引源」添加。",
    statPlugins: (n) => `${n} 个插件`,
    statCategories: (n) => `${n} 个分类`,
    statUpdated: (date) => `更新于 ${date}`,
    all: "全部",
    catalog: "插件",
    filterLabel: "筛选插件",
    filterPlaceholder: "按名称、包名或用途筛选",
    count: (n) => `${n} 个插件`,
    empty: "没有匹配的插件，换个关键词试试。",
    copyInstall: "复制安装命令",
    copyInstallFor: (name) => `复制安装命令：${name}`,
    copy: "复制",
    needs: (list) => `依赖 ${list}`,
    recent: "最近发布",
    changelog: "版本动态",
    changelogLead: "所有插件的完整版本时间线，数据来自 npm。",
    allReleases: "查看全部版本动态",
    footerData: (date) => `版本与包信息取自 npm，生成于 ${date}。`,
    source: "源码",
    npmProfile: "npm 主页",
    officialDocs: "DSH 官方文档",
    back: "全部插件",
    install: "安装",
    installFirst: (list) => `这个插件需要先装 ${list}，命令会按顺序一起装上。`,
    installAuto: (list) => `这个插件依赖 ${list}，安装时会自动一起装上。`,
    about: "说明",
    readmeFallback: "这个包没有中文 README，下面是英文原文。",
    readmeMissing: "这个包没有附带 README。",
    facts: "基本信息",
    version: "版本",
    released: "发布于",
    firstPublished: "首次发布",
    type: "类型",
    webUi: "含 Web 界面",
    dependsOn: "依赖",
    usedBy: "被依赖",
    license: "许可证",
    licenseFile: "见 LICENSE",
    links: "链接",
    issues: "反馈问题",
    toc: "本页内容",
    history: "版本记录",
    olderVersions: (n) => `还有 ${n} 个更早的版本，见 npm。`,
    related: "同类插件",
    kind: { preset: "预设", plugin: "插件", service: "共享服务" },
    notFoundTitle: "页面不存在",
    notFoundBody: "这个地址没有页面。旧的 DSH 开发索引已经下线，DSH 文档请看官方站点。",
    notFoundHome: "查看全部插件",
    pauseAnimation: "暂停动画",
    playAnimation: "播放动画",
    pauseAllAnimations: "暂停全部动画",
    playAllAnimations: "播放全部动画",
    animationControls: "动画控制",
    animatedDemosCount: (n) => `本页包含 ${n} 个动画演示`,
    animationPaused: "动画已暂停",
    animationPlaying: "动画已开始播放",
    allAnimationsPaused: "已暂停本页全部动画",
    allAnimationsPlaying: "已开始播放本页全部动画",
    diagramDescription: "图片文字说明",
  },
  en: {
    htmlLang: "en",
    siteTitle: "klarkxy's DSH plugins",
    switchLabel: "中文",
    skip: "Skip to content",
    siteNav: "Site navigation",
    breadcrumb: "Breadcrumb",
    heroEyebrow: "DeepSeek Harness · Plugins",
    heroTitleA: "klarkxy's ",
    heroTitleGrad: "DSH",
    heroTitleB: " plugins",
    heroLead: () => "DeepSeek Harness plugins and presets on npm. Install from a terminal, or add the index source under Plugins → Discover.",
    heroArg: "<package>",
    heroNote: "Replace web with your profile name. Restart the profile after installing; the plugin then shows up under Settings → Plugins.",
    marketLabel: "DSH Discover index",
    copyMarket: "Copy index URL",
    marketNote: "Enable the experimental Custom Plugin Market bundle in DSH first, then add it under Plugins → Discover → Add index source.",
    statPlugins: (n) => `${n} plugin${n === 1 ? "" : "s"}`,
    statCategories: (n) => `${n} categories`,
    statUpdated: (date) => `Updated ${date}`,
    all: "All",
    catalog: "Plugins",
    filterLabel: "Filter plugins",
    filterPlaceholder: "Filter by name, package, or purpose",
    count: (n) => `${n} plugin${n === 1 ? "" : "s"}`,
    empty: "No plugins match. Try another word.",
    copyInstall: "Copy install command",
    copyInstallFor: (name) => `Copy install command for ${name}`,
    copy: "Copy",
    needs: (list) => `Depends on ${list}`,
    recent: "Recent releases",
    changelog: "Release timeline",
    changelogLead: "The complete version timeline across all plugins, straight from npm.",
    allReleases: "See the full release timeline",
    footerData: (date) => `Versions and package metadata come from npm. Generated ${date}.`,
    source: "Source",
    npmProfile: "npm profile",
    officialDocs: "Official DSH docs",
    back: "All plugins",
    install: "Install",
    installFirst: (list) => `This plugin needs ${list} installed first; the commands install them in order.`,
    installAuto: (list) => `This plugin depends on ${list}; they are installed with it automatically.`,
    about: "About",
    readmeFallback: "This package has no English README; the Chinese original follows.",
    readmeMissing: "This package ships no README.",
    facts: "Details",
    version: "Version",
    released: "Released",
    firstPublished: "First published",
    type: "Type",
    webUi: "includes a Web UI",
    dependsOn: "Depends on",
    usedBy: "Used by",
    license: "License",
    licenseFile: "See LICENSE",
    links: "Links",
    issues: "Report an issue",
    toc: "On this page",
    history: "Version history",
    olderVersions: (n) => `${n} older versions on npm.`,
    related: "More in this category",
    kind: { preset: "Preset", plugin: "Plugin", service: "Shared service" },
    notFoundTitle: "Page not found",
    notFoundBody: "Nothing lives at this address. The old DSH development index is gone; read the official site for DSH docs.",
    notFoundHome: "See all plugins",
    pauseAnimation: "Pause animation",
    playAnimation: "Play animation",
    pauseAllAnimations: "Pause all animations",
    playAllAnimations: "Play all animations",
    animationControls: "Animation controls",
    animatedDemosCount: (n) => `${n} animated demo${n === 1 ? "" : "s"} on this page`,
    animationPaused: "Animation paused",
    animationPlaying: "Animation playing",
    allAnimationsPaused: "All animations paused",
    allAnimationsPlaying: "All animations playing",
    diagramDescription: "Text description",
  },
};

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
export const day = (iso) => dateFormat.format(new Date(iso));

// ---------------------------------------------------------------------------
// Catalog validation

export function validateCatalog(catalog) {
  const errors = [];
  const categories = new Set(catalog.categories.map((c) => c.id));
  const slugs = new Set();
  const packages = new Set();
  for (const p of catalog.plugins) {
    if (!/^[a-z0-9-]+$/.test(p.slug ?? "")) errors.push(`${p.package}: bad slug`);
    if (slugs.has(p.slug)) errors.push(`${p.slug}: duplicate slug`);
    if (packages.has(p.package)) errors.push(`${p.package}: duplicate package`);
    slugs.add(p.slug);
    packages.add(p.package);
    if (!categories.has(p.category)) errors.push(`${p.slug}: unknown category ${p.category}`);
    if (!T.zh.kind[p.kind]) errors.push(`${p.slug}: unknown kind ${p.kind}`);
    if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(p.repository ?? "")) errors.push(`${p.slug}: repository must be https://github.com/owner/repo`);
    for (const lang of LANGS) {
      if (!p.title?.[lang]) errors.push(`${p.slug}: missing title.${lang}`);
      if (!p.summary?.[lang]) errors.push(`${p.slug}: missing summary.${lang}`);
      if (!p.readme?.[lang]) errors.push(`${p.slug}: missing readme.${lang}`);
    }
  }
  for (const c of catalog.categories) {
    for (const lang of LANGS) if (!c.title?.[lang] || !c.summary?.[lang]) errors.push(`category ${c.id}: missing ${lang} copy`);
  }
  if (errors.length) throw new Error(`site/catalog.json is invalid:\n  ${errors.join("\n  ")}`);
}

// ---------------------------------------------------------------------------
// README rendering

const SEPARATOR_TEXT = /^[\s|·/,，、]*(English|中文|简体中文|Chinese)?[\s|·/,，、]*$/i;

/** GitHub-compatible heading slugs, de-duplicated per document. */
export function makeSlugger() {
  const seen = new Map();
  return (text) => {
    const base = text.toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-") || "section";
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };
}

function plainText(html) {
  return html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

export function extractSvgDesc(svgText) {
  const match = /<desc\b[^>]*>([\s\S]*?)<\/desc>/i.exec(String(svgText ?? ""));
  if (!match) return "";
  return plainText(match[1]).replace(/\s+/g, " ").trim();
}

function attr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : "";
}

const isSafeUrl = (url) => /^(https?:|mailto:|#)/i.test(url) || !/^[^/?#]*:/.test(url);

/**
 * ctx: {
 *   repository: "https://github.com/o/r", directory: "packages/x", readmePath: "docs/README.zh-CN.md",
 *   assetPages: { [packagePath]: href },
 *   readmePages: { [repoPath]: href }, packagePages: { [npmName]: href },
 *   idPrefix: "d-" (optional; prefixes generated heading ids, e.g. for the catalog details block)
 * }
 * Returns { html, toc: [{ id, text }] }.
 */
export function renderReadme(markdown, ctx) {
  const dir = ctx.directory ? `${ctx.directory.replace(/\/$/, "")}/` : "";
  const readmeDir = `${dir}${ctx.readmePath}`.replace(/[^/]*$/, "");
  const [, owner, repo] = /github\.com\/([^/]+)\/([^/]+)/.exec(ctx.repository);
  const blobPrefix = new RegExp(`^https://github\\.com/${owner}/${repo}/blob/[^/]+/`, "i");

  const toRepoPath = (href) => {
    const url = new URL(href, `https://repo.invalid/${readmeDir}`);
    return { path: decodeURIComponent(url.pathname.slice(1)), hash: url.hash };
  };
  const readmePage = (path) => ctx.readmePages?.[path];
  const assetRelPath = (path) => (!dir || path.startsWith(dir)) ? path.slice(dir.length) : undefined;
  const assetPage = (path) => {
    const rel = assetRelPath(path);
    return rel !== undefined ? ctx.assetPages?.[rel] : undefined;
  };
  const posterPage = (path) => {
    const rel = assetRelPath(path);
    if (rel === undefined || !isGifPath(rel)) return undefined;
    return ctx.assetPages?.[posterPathFor(rel)];
  };
  const svgDesc = (path) => {
    const rel = assetRelPath(path);
    return rel !== undefined ? ctx.svgDescriptions?.[rel] : undefined;
  };
  const uiLang = ctx.lang === "en" ? "en" : "zh";
  const ui = T[uiLang];
  let gifCount = 0;

  const mapLink = (href) => {
    if (!href) return null;
    if (href.startsWith("#")) return href;
    if (/^https?:/i.test(href)) {
      const npm = /^https:\/\/(?:www\.)?npmjs\.com\/package\/((?:@[^/]+\/)?[^/?#]+)\/?(?:[?#].*)?$/i.exec(href);
      if (npm && ctx.packagePages?.[npm[1]]) return ctx.packagePages[npm[1]];
      if (blobPrefix.test(href)) {
        const page = readmePage(href.replace(blobPrefix, "").replace(/[?#].*$/, ""));
        if (page) return page;
      }
      return href;
    }
    if (/^mailto:/i.test(href)) return href;
    if (/^[^/?#]*:/.test(href)) return null; // javascript:, data:, etc.
    const { path, hash } = toRepoPath(href);
    const page = readmePage(path);
    if (page) return page + hash;
    const asset = assetPage(path);
    if (asset) return asset + hash;
    return `${ctx.repository}/blob/HEAD/${path}${hash}`;
  };

  const mapImage = (src) => {
    if (!src) return null;
    if (/^https:/i.test(src)) return src;
    if (/^[^/?#]*:/.test(src)) return null;
    const { path } = toRepoPath(src);
    const asset = assetPage(path);
    if (asset) return asset;
    return `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${path}`;
  };

  const isLangSwitch = (token) =>
    token.type === "paragraph" &&
    token.tokens.some((t) => t.type === "link") &&
    token.tokens.every((t) =>
      t.type === "link"
        ? Boolean(readmePage(blobPrefix.test(t.href) ? t.href.replace(blobPrefix, "") : /^[a-z]+:/i.test(t.href) ? "" : toRepoPath(t.href).path))
        : t.type === "text" && SEPARATOR_TEXT.test(t.text),
    );

  const imageTag = (src, alt, title) => {
    const url = mapImage(src);
    if (!url || !isSafeUrl(url)) return esc(alt);
    const localPath = !/^https?:/i.test(src) && !/^[^/?#]*:/.test(src) ? toRepoPath(src).path : "";
    const posterUrl = localPath ? posterPage(localPath) : undefined;
    if (posterUrl && isSafeUrl(posterUrl)) {
      gifCount++;
      const cleanAlt = String(alt ?? "").trim();
      const pauseAria = cleanAlt
        ? (uiLang === "zh" ? `${ui.pauseAnimation}：${cleanAlt}` : `${ui.pauseAnimation}: ${cleanAlt}`)
        : ui.pauseAnimation;
      const playAria = cleanAlt
        ? (uiLang === "zh" ? `${ui.playAnimation}：${cleanAlt}` : `${ui.playAnimation}: ${cleanAlt}`)
        : ui.playAnimation;
      const caption = cleanAlt ? `<figcaption class="gif-caption">${esc(cleanAlt)}</figcaption>` : "";
      return (
        `<figure class="gif-player" data-gif-state="playing">` +
        `<picture>` +
        `<source srcset="${esc(posterUrl)}" media="(prefers-reduced-motion: reduce)">` +
        `<img src="${esc(url)}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ""} data-gif-src="${esc(url)}" data-poster-src="${esc(posterUrl)}" loading="lazy">` +
        `</picture>` +
        `<div class="gif-bar">` +
        caption +
        `<button type="button" class="gif-toggle" aria-pressed="false"` +
        ` aria-label="${esc(pauseAria)}"` +
        ` data-label-pause="${esc(ui.pauseAnimation)}"` +
        ` data-label-play="${esc(ui.playAnimation)}"` +
        ` data-aria-pause="${esc(pauseAria)}"` +
        ` data-aria-play="${esc(playAria)}"` +
        ` data-status-paused="${esc(ui.animationPaused)}"` +
        ` data-status-playing="${esc(ui.animationPlaying)}">` +
        `<span class="gif-toggle-icon" aria-hidden="true">❚❚</span>` +
        `<span class="gif-toggle-label">${esc(ui.pauseAnimation)}</span>` +
        `</button>` +
        `</div>` +
        `</figure>`
      );
    }
    const img = `<img src="${esc(url)}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ""} loading="lazy">`;
    const desc = localPath ? svgDesc(localPath) : "";
    if (desc) {
      return (
        `<div class="diagram-figure">` +
        img +
        `<details class="diagram-desc"><summary>${esc(ui.diagramDescription)}</summary><p>${esc(desc)}</p></details>` +
        `</div>`
      );
    }
    return img;
  };

  const slug = makeSlugger();
  const toc = [];
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const text = plainText(inner).trim();
        const id = `${ctx.idPrefix ?? ""}${slug(text)}`;
        const level = Math.min(Math.max(depth, 2), 6);
        if (level === 2) toc.push({ id, text });
        return `<h${level} id="${esc(id)}">${inner}</h${level}>\n`;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const url = mapLink(href);
        if (!url || !isSafeUrl(url)) return inner;
        return `<a href="${esc(url)}"${title ? ` title="${esc(title)}"` : ""}>${inner}</a>`;
      },
      image({ href, title, text }) {
        return imageTag(href, text, title);
      },
      paragraph({ tokens }) {
        const inner = this.parser.parseInline(tokens).trim();
        if (/^<(?:figure|div)\b[^>]*class="(?:gif-player|diagram-figure)"[\s\S]*<\/(?:figure|div)>$/.test(inner)) {
          return `${inner}\n`;
        }
        return `<p>${inner}</p>\n`;
      },
      code({ text, lang }) {
        const language = (lang ?? "").split(/\s/)[0];
        return `<div class="code-wrap"><pre><code${language ? ` class="language-${esc(language)}"` : ""}>${esc(text.replace(/\n$/, ""))}</code></pre></div>\n`;
      },
      // Raw HTML is never passed through. Images survive; other tags are dropped, text is escaped.
      html({ text, block }) {
        const source = text.replace(/<!--[\s\S]*?-->/g, "");
        if (!block) {
          if (/^<br\s*\/?>$/i.test(source.trim())) return "<br>";
          if (/^<img\b/i.test(source.trim())) return imageTag(attr(source, "src"), attr(source, "alt"));
          return "";
        }
        const images = [...source.matchAll(/<img\b[^>]*>/gi)].map((m) => imageTag(attr(m[0], "src"), attr(m[0], "alt")));
        const rest = source.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        const hasBlockMedia = images.some((item) => /^<(?:figure|div)\b/i.test(item));
        const mediaWrap = images.length
          ? (hasBlockMedia ? `<div class="readme-figure">${images.join(" ")}</div>` : `<p class="readme-figure">${images.join(" ")}</p>`)
          : "";
        return [mediaWrap, rest ? `<p>${esc(rest)}</p>` : ""].join("\n");
      },
    },
  });

  const isIgnorableSpace = (t) =>
    t.type === "space" ||
    (t.type === "html" && t.text.replace(/<!--[\s\S]*?-->/g, "").trim() === "");

  const tokenText = (token) =>
    Array.isArray(token?.tokens) && token.tokens.length
      ? token.tokens.map(tokenText).join("")
      : String(token?.text ?? "");

  const hasImageToken = (token) =>
    token?.type === "image" ||
    (token?.type === "html" && /<img\b/i.test(token.text ?? "")) ||
    (Array.isArray(token?.tokens) && token.tokens.some(hasImageToken));

  const isImageOnlyToken = (token) => {
    if (token.type === "html") {
      const stripped = token.text.replace(/<!--[\s\S]*?-->/g, "").trim();
      return /<img\b/i.test(stripped) && stripped.replace(/<[^>]*>/g, "").trim() === "";
    }
    if (token.type === "paragraph") {
      const inline = token.tokens ?? [];
      return (
        inline.some((c) => c.type === "image" || (c.type === "html" && /<img\b/i.test(c.text ?? ""))) &&
        inline.every((c) => c.type === "image" || c.type === "br" || (c.type === "text" && !c.text.trim()) || (c.type === "html" && /^<\/?(?:br|img)\b[^>]*>$/i.test(c.text.trim())))
      );
    }
    return false;
  };

  const isImageOrLinkedImageParagraph = (token) => {
    if (token.type !== "paragraph") return false;
    const inline = token.tokens ?? [];
    const isMedia = (c) =>
      c.type === "image" ||
      (c.type === "html" && /<img\b/i.test(c.text ?? "")) ||
      (c.type === "link" && Array.isArray(c.tokens) && c.tokens.length > 0 && c.tokens.every(isMedia));
    return (
      inline.some(isMedia) &&
      inline.every((c) => isMedia(c) || c.type === "br" || (c.type === "text" && !c.text.trim()) || (c.type === "html" && /^<\/?(?:br|img)\b[^>]*>$/i.test(c.text.trim())))
    );
  };

  const tokens = marked.lexer(markdown);
  const firstContent = tokens.findIndex((t) => !isIgnorableSpace(t));
  if (firstContent >= 0 && tokens[firstContent].type === "heading" && tokens[firstContent].depth === 1) tokens.splice(firstContent, 1);
  for (let i = tokens.length - 1; i >= 0; i--) if (isLangSwitch(tokens[i])) tokens.splice(i, 1);

  if (ctx.stripSiteChrome) {
    for (let i = tokens.length - 1; i >= 0; i--) {
      const tok = tokens[i];
      if (tok.type !== "heading" || tok.depth !== 2) continue;
      let end = tokens.length;
      for (let j = i + 1; j < tokens.length; j++) {
        if (tokens[j].type === "heading" && tokens[j].depth <= 2) {
          end = j;
          break;
        }
      }
      const heading = tokenText(tok).trim();
      if (/^(?:安装(?:方式|说明)?|install(?:ation)?)$/i.test(heading)) {
        tokens.splice(i, end - i);
        continue;
      }
      if (/^(?:许可证|license)$/i.test(heading)) {
        const sectionRaw = tokens.slice(i + 1, end).map((t) => t.raw ?? "").join("\n");
        if (!/\bNOTICE(?:\.md)?\b/.test(sectionRaw)) tokens.splice(i, end - i);
        continue;
      }
      if (/^(?:演示|示例|demo|preview|screenshots?)$/i.test(heading)) {
        const body = tokens.slice(i + 1, end).filter((t) => !isIgnorableSpace(t));
        if (body.length > 0 && body.every(isImageOnlyToken)) tokens.splice(i, 1);
      }
    }
    const firstIdx = tokens.findIndex((t) => !isIgnorableSpace(t));
    const nextIdx = firstIdx >= 0 ? tokens.findIndex((t, idx) => idx > firstIdx && !isIgnorableSpace(t)) : -1;
    const hasSubstantiveBody =
      firstIdx >= 0 &&
      tokens.slice(firstIdx + 1).some(
        (t) =>
          t.type === "list" ||
          t.type === "table" ||
          t.type === "code" ||
          t.type === "blockquote" ||
          (t.type === "paragraph" && !isImageOrLinkedImageParagraph(t)),
      );
    if (
      firstIdx >= 0 &&
      nextIdx >= 0 &&
      hasSubstantiveBody &&
      tokens[firstIdx].type === "paragraph" &&
      !hasImageToken(tokens[firstIdx]) &&
      !/<img\b/i.test(tokens[firstIdx].raw ?? "") &&
      tokens[nextIdx].type !== "list" &&
      !/[:：]\s*$/.test(tokens[firstIdx].text.trim())
    ) {
      tokens.splice(firstIdx, 1);
    }
  }

  const html = marked
    .parser(tokens)
    .replaceAll("<table>", '<div class="table-wrap"><table>')
    .replaceAll("</table>", "</table></div>");
  return { html, toc, gifCount };
}

// ---------------------------------------------------------------------------
// Derived plugin facts

const peerDsh = (manifest) =>
  Object.entries(manifest.peerDependencies ?? {}).find(([name]) => /^@deepseek-ai\/dsh-/.test(name))?.[1];

export function derive(catalog, data) {
  const byPackage = new Map(catalog.plugins.map((p) => [p.package, p]));
  const refs = new Map();
  for (const p of catalog.plugins) {
    const m = data[p.package].manifest;
    const known = (source) => Object.keys(source ?? {}).filter((n) => byPackage.has(n) && n !== p.package);
    // `dependencies` ship with the plugin (the plugin manager runs `pnpm add`, and profiles set
    // autoInstallPeers: false), so only a required peer listed in this catalog needs its own command.
    refs.set(p.package, {
      deps: [...new Set([...known(m.dependencies), ...known(m.peerDependencies)])].sort(),
      peers: known(m.peerDependencies).filter((n) => m.peerDependenciesMeta?.[n]?.optional !== true).sort(),
    });
  }
  const chain = (name, seen = new Set()) => {
    const out = [];
    for (const d of refs.get(name).peers) {
      if (seen.has(d)) continue;
      seen.add(d);
      out.push(...chain(d, seen), d);
    }
    return out;
  };
  return catalog.plugins.map((p) => {
    const d = data[p.package];
    const install = [...new Set([...chain(p.package), p.package])];
    return {
      ...p,
      npm: d,
      deps: refs.get(p.package).deps.map((n) => byPackage.get(n)),
      dependents: catalog.plugins.filter((o) => refs.get(o.package).deps.includes(p.package)),
      installPackages: install.map((n) => byPackage.get(n)),
      commands: install.map((n) => `dsh plugin --profile web add ${n}`),
      requires: { dsh: d.manifest.engines?.dsh ?? peerDsh(d.manifest), node: d.manifest.engines?.node },
      webUi: Boolean(d.manifest.dsh?.client),
    };
  });
}

// ---------------------------------------------------------------------------
// Page chrome

function monogram(plugin) {
  const parts = plugin.slug.split("-");
  const letters = parts.length > 1 ? (parts[0][0] + parts[1][0]).toUpperCase() : parts[0][0].toUpperCase() + parts[0][1];
  const color = CATEGORY_COLORS[plugin.category] ?? "#3c63e8";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36"><rect x="3" y="3" width="30" height="30" rx="8" fill="${color}"/><text x="18" y="23" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="600" fill="#fff">${esc(letters)}</text></svg>\n`;
}

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="8" fill="#1d3fbf"/><path d="M11 9v5M21 9v5M8 14h16v3a8 8 0 0 1-16 0zM16 25v4" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>\n`;

const langPrefix = (lang) => (lang === "en" ? "en/" : "");

function assetFile(slug, path) {
  if (/[\\\u0000-\u001f]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error(`Unsafe package asset path: ${path}`);
  }
  return `assets/packages/${slug}/${path}`;
}
const assetUrl = (slug, path) => assetFile(slug, path).split("/").map(encodeURIComponent).join("/");

function head({ lang, title, description, root, path, altPath, catalog, assetVersion }) {
  const t = T[lang];
  const other = lang === "zh" ? "en" : "zh";
  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="light dark">
<link rel="canonical" href="${esc(catalog.siteUrl + path)}">
<link rel="alternate" hreflang="${T[lang].htmlLang}" href="${esc(catalog.siteUrl + path)}">
<link rel="alternate" hreflang="${T[other].htmlLang}" href="${esc(catalog.siteUrl + altPath)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<link rel="icon" href="${root}assets/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="${root}assets/site.css?v=${assetVersion}">
<script src="${root}assets/site.js?v=${assetVersion}" defer></script>
</head>
<body>
<a class="skip" href="#main">${t.skip}</a>
<header class="masthead">
<div class="wrap masthead-inner">
<a class="brand" href="${root}${langPrefix(lang) || "./"}"><img class="mark" src="${root}assets/mark.svg" width="26" height="26" alt="">${esc(t.siteTitle)}</a>
<nav class="masthead-nav" aria-label="${esc(t.siteNav)}">
<a href="${root}${langPrefix(lang)}changelog/">${t.changelog}</a>
<a href="${root}${altPath}" hreflang="${T[other].htmlLang}" lang="${T[other].htmlLang}">${t.switchLabel}</a>
<a href="${esc(catalog.source)}">GitHub</a>
</nav>
</div>
</header>
`;
}

function foot({ lang, generatedAt, catalog, root }) {
  const t = T[lang];
  return `<footer class="site-foot">
<div class="wrap foot-inner">
<p>${esc(t.footerData(day(generatedAt)))}</p>
<ul>
<li><a href="${esc(catalog.source)}">${t.source}</a></li>
<li><a href="${root}${langPrefix(lang)}changelog/">${t.changelog}</a></li>
<li><a href="${esc(catalog.owner.npm)}">${t.npmProfile}</a></li>
<li><a href="${OFFICIAL_DOCS}${lang === "en" ? "en/" : ""}">${t.officialDocs}</a></li>
<li><a href="${root}plugins.json">plugins.json</a></li>
</ul>
</div>
</footer>
</body>
</html>
`;
}

const iconImg = (root, plugin, size) =>
  `<img class="icon" src="${root}assets/icons/${plugin.slug}.svg" width="${size}" height="${size}" alt="">`;

function copyButton(lang, commands, label, variant = "", ariaLabel = "") {
  const aria = ariaLabel ? ` aria-label="${esc(ariaLabel)}"` : "";
  return `<button type="button" class="copy${variant ? ` ${variant}` : ""}" data-copy="${esc(commands.join("\n"))}" data-done="${lang === "zh" ? "已复制" : "Copied"}"${aria}>${esc(label)}</button>`;
}

// ---------------------------------------------------------------------------
// Pages

function homePage(ctx, lang) {
  const { catalog, plugins, generatedAt } = ctx;
  const t = T[lang];
  const root = lang === "en" ? "../" : "";
  const path = langPrefix(lang);
  const pageFor = (p) => `${root}${langPrefix(lang)}plugins/${p.slug}/`;
  const categories = catalog.categories
    .map((c) => ({ ...c, members: plugins.filter((p) => p.category === c.id) }))
    .filter((c) => c.members.length);

  const sections = categories
    .map((c) => {
      const rows = c.members
        .map((p) => {
          const needs = p.deps.length ? `<span class="needs">${esc(t.needs(p.deps.map((d) => d.title[lang]).join("、")))}</span>` : "";
          const haystack = [p.title.zh, p.title.en, p.package, p.summary[lang], c.title[lang]].join(" ").toLowerCase();
          return `<li class="row" data-search="${esc(haystack)}" data-category="${esc(c.id)}">
${iconImg(root, p, 40)}
<div class="row-text">
<h4><a class="row-link" href="${pageFor(p)}">${esc(p.title[lang])}</a><span class="tag">${esc(t.kind[p.kind])}</span></h4>
<code class="pkg">${esc(p.package)}</code>
<p>${esc(p.summary[lang])}</p>
</div>
<div class="row-meta">
<span class="ver">${esc(p.npm.version)}</span>
<span>${day(p.npm.modified)}</span>
${needs}
${copyButton(lang, p.commands, t.copy, "", t.copyInstallFor(p.title[lang]))}
</div>
</li>`;
        })
        .join("\n");
      return `<section class="shelf" aria-labelledby="cat-${c.id}">
<div class="shelf-head">
<h3 id="cat-${c.id}">${esc(c.title[lang])}</h3>
<p>${esc(c.summary[lang])}</p>
</div>
<ul class="rows">
${rows}
</ul>
</section>`;
    })
    .join("\n");

  const catnav = `<nav class="catnav" aria-label="${esc(t.catalog)}">
<div class="wrap">
<ul>
<li><a href="#main" data-category="" aria-current="true">${esc(t.all)}<span class="n">${plugins.length}</span></a></li>
${categories.map((c) => `<li><a href="#cat-${c.id}" data-category="${esc(c.id)}">${esc(c.title[lang])}<span class="n">${c.members.length}</span></a></li>`).join("\n")}
</ul>
</div>
</nav>`;

  const allVersions = plugins.flatMap((p) => p.npm.versions.map((v) => ({ p, ...v })));
  const releases = allVersions
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 8)
    .map(
      (r) => `<li><time datetime="${esc(r.date)}">${day(r.date)}</time><a href="${pageFor(r.p)}">${esc(r.p.title[lang])}</a><span class="ver">${esc(r.version)}</span></li>`,
    )
    .join("\n");

  return (
    head({ ...ctx, lang, root, path, altPath: lang === "zh" ? "en/" : "", title: t.siteTitle, description: t.heroLead(plugins.length) }) +
    `<main id="main">
<section class="hero">
<div class="wrap">
<p class="eyebrow">${esc(t.heroEyebrow)}</p>
<h1>${esc(t.heroTitleA)}<span class="grad">${esc(t.heroTitleGrad)}</span>${esc(t.heroTitleB)}</h1>
<p class="lede">${esc(t.heroLead(plugins.length))}</p>
<pre class="terminal hero-terminal" aria-label="${esc(t.install)}"><span class="prompt" aria-hidden="true">$</span> dsh plugin --profile web add <span class="arg">${esc(t.heroArg)}</span></pre>
<p class="hero-note">${esc(t.heroNote)}</p>
<div class="hero-market"><span>${esc(t.marketLabel)}</span><code>${esc(MARKET_INDEX_URL)}</code>${copyButton(lang, [MARKET_INDEX_URL], t.copyMarket)}<span class="small">${esc(t.marketNote)}</span></div>
<ul class="hero-stats">
<li><strong>${plugins.length}</strong> ${esc(t.statPlugins(plugins.length).replace(String(plugins.length), "").trim())}</li>
<li><strong>${categories.length}</strong> ${esc(t.statCategories(categories.length).replace(String(categories.length), "").trim())}</li>
<li>${esc(t.statUpdated(day(generatedAt)))}</li>
</ul>
</div>
</section>
${catnav}
<section class="catalog wrap" aria-labelledby="catalog-title">
<div class="catalog-bar">
<h2 id="catalog-title">${t.catalog}</h2>
<div class="filter" hidden>
<label for="filter" class="sr-only">${t.filterLabel}</label>
<input id="filter" type="search" placeholder="${esc(t.filterPlaceholder)}" autocomplete="off" spellcheck="false">
<span class="count" data-template="${esc(t.count("{n}"))}" data-single="${esc(t.count(1))}" aria-live="polite">${esc(t.count(plugins.length))}</span>
</div>
</div>
${sections}
<p class="empty" hidden>${esc(t.empty)}</p>
</section>
<section class="releases wrap" aria-labelledby="releases-title">
<h2 id="releases-title">${t.recent}</h2>
<ol>
${releases}
</ol>
<p class="more"><a href="${root}${langPrefix(lang)}changelog/">${esc(t.allReleases)} →</a></p>
</section>
</main>
` +
    foot({ ...ctx, lang, root })
  );
}

function changelogPage(ctx, lang) {
  const { plugins } = ctx;
  const t = T[lang];
  const root = lang === "en" ? "../../" : "../";
  const path = `${langPrefix(lang)}changelog/`;
  const altPath = `${lang === "zh" ? "en/" : ""}changelog/`;
  const pageFor = (p) => `${root}${langPrefix(lang)}plugins/${p.slug}/`;

  const entries = plugins
    .flatMap((p) => p.npm.versions.map((v) => ({ p, ...v })))
    .sort((a, b) => b.date.localeCompare(a.date));
  const months = new Map();
  for (const e of entries) {
    const key = day(e.date).slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(e);
  }
  const body = [...months]
    .map(
      ([month, list]) => `<section class="month" aria-labelledby="m-${month}">
<h2 id="m-${month}">${month}</h2>
<ol>
${list.map((e) => `<li><time datetime="${esc(e.date)}">${day(e.date)}</time><a href="${pageFor(e.p)}">${esc(e.p.title[lang])}</a><span class="ver">${esc(e.version)}</span></li>`).join("\n")}
</ol>
</section>`,
    )
    .join("\n");

  return (
    head({ ...ctx, lang, root, path, altPath, title: `${t.changelog} · ${t.siteTitle}`, description: t.changelogLead }) +
    `<main id="main" class="wrap changelog">
<h1>${esc(t.changelog)}</h1>
<p class="lede">${esc(t.changelogLead)}</p>
${body}
</main>
` +
    foot({ ...ctx, lang, root })
  );
}

function detailPage(ctx, plugin, lang) {
  const { catalog, plugins } = ctx;
  const t = T[lang];
  const root = lang === "en" ? "../../../" : "../../";
  const path = `${langPrefix(lang)}plugins/${plugin.slug}/`;
  const altPath = `${lang === "zh" ? "en/" : ""}plugins/${plugin.slug}/`;
  const pageFor = (p, l = lang) => `${root}${langPrefix(l)}plugins/${p.slug}/`;
  const category = catalog.categories.find((c) => c.id === plugin.category);
  const npm = plugin.npm;
  const dir = plugin.directory ? `${plugin.directory}/` : "";

  // README: prefer this language, fall back to the other one.
  const other = lang === "zh" ? "en" : "zh";
  const own = npm.readme[lang];
  const readme = own ?? npm.readme[other];
  const readmePages = {};
  for (const l of LANGS) {
    readmePages[`${dir}${plugin.readme[l]}`] = pageFor(plugin, l);
    if (npm.readme[l]?.path && npm.readme[l].path !== plugin.readme[l]) {
      readmePages[`${dir}${npm.readme[l].path}`] = pageFor(plugin, l);
    }
  }
  const packagePages = Object.fromEntries(plugins.map((p) => [p.package, pageFor(p)]));
  const assetPages = Object.fromEntries(Object.keys(npm.assets ?? {}).map(file => [file, root + assetUrl(plugin.slug, file)]));
  const svgDescriptions = {};
  for (const [file, base64] of Object.entries(npm.assets ?? {})) {
    if (!/\.svg$/i.test(file) || typeof base64 !== "string") continue;
    const desc = extractSvgDesc(Buffer.from(base64, "base64").toString("utf8"));
    if (desc) svgDescriptions[file] = desc;
  }
  const readmeLang = readme && !own ? other : lang;
  const rendered = readme
    ? renderReadme(readme.text, {
        repository: plugin.repository,
        directory: plugin.directory,
        readmePath: readme.path,
        assetPages,
        svgDescriptions,
        readmePages,
        packagePages,
        lang: readmeLang,
        stripSiteChrome: true,
      })
    : { html: `<p>${t.readmeMissing}</p>`, toc: [], gifCount: 0 };
  const readmeNote = readme && !own ? t.readmeFallback : "";
  const gifToolbar = rendered.gifCount >= 2
    ? `<div class="gif-toolbar" role="region" aria-label="${esc(t.animationControls)}">` +
      `<button type="button" class="gif-toggle gif-toggle-all" aria-pressed="false"` +
      ` data-label-pause="${esc(t.pauseAllAnimations)}"` +
      ` data-label-play="${esc(t.playAllAnimations)}"` +
      ` data-status-paused="${esc(t.allAnimationsPaused)}"` +
      ` data-status-playing="${esc(t.allAnimationsPlaying)}">` +
      `<span class="gif-toggle-icon" aria-hidden="true">❚❚</span>` +
      `<span class="gif-toggle-label">${esc(t.pauseAllAnimations)}</span>` +
      `</button>` +
      `<span class="gif-toolbar-count">${esc(t.animatedDemosCount(rendered.gifCount))}</span>` +
      `</div>\n`
    : "";
  const readmeBody = readme && !own ? `<div lang="${T[other].htmlLang}">\n${rendered.html}</div>\n` : rendered.html;

  const list = (items) => items.map((p) => `<a href="${pageFor(p)}">${esc(p.title[lang])}</a>`).join("、");
  const manualDeps = plugin.installPackages.filter((p) => p.slug !== plugin.slug);
  const dependencyNames = new Set(Object.keys(plugin.npm.manifest.dependencies ?? {}));
  const autoDeps = plugin.deps.filter((p) => dependencyNames.has(p.package));
  const depsNote = manualDeps.length
    ? `<p class="small">${t.installFirst(list(manualDeps))}</p>`
    : autoDeps.length
      ? `<p class="small">${t.installAuto(list(autoDeps))}</p>`
      : "";
  const licenseLabel =
    npm.manifest.license === "SEE LICENSE IN LICENSE"
      ? t.licenseFile
      : esc(npm.manifest.license ?? (assetPages.LICENSE ? t.licenseFile : "—"));
  const license = assetPages.LICENSE
    ? `<a href="${esc(assetPages.LICENSE)}">${licenseLabel}</a>`
    : npm.manifest.license === "SEE LICENSE IN LICENSE" && npm.files.includes("/LICENSE")
      ? `<a href="${esc(`${plugin.repository}/blob/HEAD/${dir}LICENSE`)}">${t.licenseFile}</a>`
      : esc(npm.manifest.license ?? "—");
  const facts = [
    [t.version, `<span class="ver">${esc(npm.version)}</span>`],
    [t.released, `<time datetime="${esc(npm.modified)}">${day(npm.modified)}</time>`],
    [t.firstPublished, `<time datetime="${esc(npm.created)}">${day(npm.created)}</time>`],
    plugin.requires.dsh && ["DSH", `<code>${esc(plugin.requires.dsh)}</code>`],
    plugin.requires.node && ["Node.js", `<code>${esc(plugin.requires.node)}</code>`],
    [t.type, esc(t.kind[plugin.kind] + (plugin.webUi ? (lang === "zh" ? "，" : ", ") + t.webUi : ""))],
    plugin.deps.length && [t.dependsOn, list(plugin.deps)],
    plugin.dependents.length && [t.usedBy, list(plugin.dependents)],
    [t.license, license],
  ]
    .filter(Boolean)
    .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
    .join("\n");

  const issues = npm.manifest.bugs?.url ?? `${plugin.repository}/issues`;
  const sourceUrl = plugin.directory ? `${plugin.repository}/tree/HEAD/${plugin.directory}` : plugin.repository;
  const tocEntries = rendered.toc;
  const toc =
    tocEntries.length >= 3
      ? `<nav class="toc" aria-labelledby="toc-title"><h2 id="toc-title">${t.toc}</h2><ol>${tocEntries
          .map((h) => `<li><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`)
          .join("")}</ol></nav>`
      : "";

  const shown = npm.versions.slice(0, 8);
  const history = `<ol class="history">${shown
    .map((v) => `<li><span class="ver">${esc(v.version)}</span><time datetime="${esc(v.date)}">${day(v.date)}</time></li>`)
    .join("")}</ol>${
    npm.versions.length > shown.length
      ? `<p class="small"><a href="https://www.npmjs.com/package/${plugin.package}?activeTab=versions">${esc(t.olderVersions(npm.versions.length - shown.length))}</a></p>`
      : ""
  }`;

  const related = plugins.filter((p) => p.category === plugin.category && p.slug !== plugin.slug);
  const relatedBlock = related.length
    ? `<section class="related wrap" aria-labelledby="related-title"><h2 id="related-title">${t.related}</h2><ul>${related
        .map((p) => `<li class="card">${iconImg(root, p, 28)}<a href="${pageFor(p)}">${esc(p.title[lang])}</a><span>${esc(p.summary[lang])}</span></li>`)
        .join("")}</ul></section>`
    : "";

  return (
    head({ ...ctx, lang, root, path, altPath, title: `${plugin.title[lang]} · ${t.siteTitle}`, description: plugin.summary[lang] }) +
    `<main id="main">
<div class="wrap">
<nav class="crumbs" aria-label="${esc(t.breadcrumb)}"><a href="${root}${langPrefix(lang) || "./"}">${t.back}</a><span aria-hidden="true">/</span><a href="${root}${langPrefix(lang) || "./"}#cat-${category.id}">${esc(category.title[lang])}</a></nav>
<header class="plugin-head">
${iconImg(root, plugin, 64)}
<div>
<h1>${esc(plugin.title[lang])}</h1>
<code class="pkg">${esc(plugin.package)}</code>
<div class="tags">
<span class="tag">${esc(t.kind[plugin.kind])}</span>
<span class="tag">${esc(category.title[lang])}</span>
${plugin.webUi ? `<span class="tag">${esc(t.webUi)}</span>` : ""}
</div>
<p class="lede">${esc(plugin.summary[lang])}</p>
</div>
</header>
<section class="install card" aria-labelledby="install-title">
<h2 id="install-title">${t.install}</h2>
<div class="terminal-wrap">
<pre class="terminal">${plugin.commands.map((c) => `<span class="prompt" aria-hidden="true">$</span> ${esc(c)}`).join("\n")}</pre>
${copyButton(lang, plugin.commands, t.copyInstall, "primary", t.copyInstallFor(plugin.title[lang]))}
</div>
${depsNote}
<p class="small">${esc(t.heroNote)}</p>
</section>
<div class="plugin-body">
<aside class="facts card" aria-labelledby="facts-title">
<h2 id="facts-title">${t.facts}</h2>
<dl>
${facts}
</dl>
<h2>${t.links}</h2>
<ul class="links">
<li><a href="https://www.npmjs.com/package/${plugin.package}">npm</a></li>
<li><a href="${esc(sourceUrl)}">${t.source}</a></li>
<li><a href="${esc(issues)}">${t.issues}</a></li>
</ul>
${toc}
<h2>${t.history}</h2>
${history}
</aside>
<article class="readme" aria-labelledby="about-title">
<h2 id="about-title" class="sr-only">${t.about}</h2>
${readmeNote ? `<p class="readme-note">${esc(readmeNote)}</p>
` : ""}${gifToolbar}${readmeBody}
</article>
</div>
</div>
${relatedBlock}
</main>
` +
    foot({ ...ctx, lang, root })
  );
}

function notFoundPage(ctx) {
  const root = new URL(ctx.catalog.siteUrl).pathname;
  const t = T.zh;
  const e = T.en;
  return (
    head({ ...ctx, lang: "zh", root, path: "404.html", altPath: "en/", title: t.notFoundTitle, description: t.notFoundBody }) +
    `<main id="main" class="wrap not-found">
<script>if (/\\/(zh\\/)?areas\\/|\\/(index|meta)\\.json$|\\/llms\\.txt$/.test(location.pathname) && !/\\/plugins\\.json$/.test(location.pathname)) location.replace(${JSON.stringify(OFFICIAL_DOCS)});</script>
<h1>${t.notFoundTitle}</h1>
<p>${t.notFoundBody}</p>
<p><a href="${root}">${t.notFoundHome}</a> · <a href="${OFFICIAL_DOCS}">${t.officialDocs}</a></p>
<p lang="en">${e.notFoundBody} <a href="${root}en/">${e.notFoundHome}</a></p>
</main>
` +
    foot({ ...ctx, lang: "zh", root })
  );
}

/** Format 1 of the DSH plugin market index. Only bundles can be installed from Discover. */
export function marketIndex(ctx) {
  const { catalog, plugins } = ctx;
  const bundles = plugins.filter((p) => p.npm.manifest.dsh?.bundle);
  const categories = Object.fromEntries(
    catalog.categories
      .filter((c) => bundles.some((p) => p.category === c.id))
      .map((c) => [c.id, { title: c.title }]),
  );
  return `${JSON.stringify(
    {
      format: 1,
      title: { en: "klarkxy's DSH plugins", zh: "klarkxy 的 DSH 插件" },
      description: {
        en: "Installable DeepSeek Harness bundles published by klarkxy.",
        zh: "klarkxy 发布的可安装 DeepSeek Harness 组合包。",
      },
      metadata: { categories },
      plugins: bundles.map((p) => ({
        name: p.package,
        title: p.title,
        description: p.summary,
        author: catalog.owner.name,
        homepage: `${catalog.siteUrl}plugins/${p.slug}/`,
        repository: { url: p.repository, ...(p.directory ? { directory: p.directory } : {}) },
        metadata: { category: p.category, keywords: p.npm.manifest.keywords ?? [] },
        versions: [{
          version: p.npm.version,
          publishTimestamp: Math.floor(Date.parse(p.npm.modified) / 1000),
          source: { type: "npm" },
          ...(p.requires.dsh ? { engines: { dsh: p.requires.dsh } } : {}),
        }].filter((v) => Number.isInteger(v.publishTimestamp) && v.publishTimestamp >= 0),
      })),
    },
    null,
    2,
  )}\n`;
}

function pluginsJson(ctx) {
  const { catalog, plugins, generatedAt } = ctx;
  return `${JSON.stringify(
    {
      generatedAt,
      site: catalog.siteUrl,
      owner: catalog.owner,
      categories: catalog.categories,
      plugins: plugins.map((p) => ({
        slug: p.slug,
        package: p.package,
        category: p.category,
        kind: p.kind,
        title: p.title,
        summary: p.summary,
        version: p.npm.version,
        released: p.npm.modified,
        firstPublished: p.npm.created,
        requires: p.requires,
        dependsOn: p.deps.map((d) => d.package),
        install: p.commands,
        page: { zh: `${catalog.siteUrl}plugins/${p.slug}/`, en: `${catalog.siteUrl}en/plugins/${p.slug}/` },
        npm: `https://www.npmjs.com/package/${p.package}`,
        repository: p.repository,
        directory: p.directory || undefined,
      })),
    },
    null,
    2,
  )}\n`;
}

function llmsTxt(ctx) {
  const { catalog, plugins } = ctx;
  const lines = [
    "# klarkxy's DSH plugins",
    "",
    "> DeepSeek Harness plugins by klarkxy, published on npm. Install with `dsh plugin --profile <profile> add <package>`; each entry lists the plugin plus any required peers, and the remaining dependencies come along automatically.",
    "",
    `Machine-readable catalog: ${catalog.siteUrl}plugins.json`,
    `DSH Discover index: ${catalog.siteUrl}index.json`,
    "",
  ];
  for (const c of catalog.categories) {
    const members = plugins.filter((p) => p.category === c.id);
    if (!members.length) continue;
    lines.push(`## ${c.title.en}`, "");
    for (const p of members) {
      const deps = p.deps.length ? ` Depends on ${p.deps.map((d) => d.package).join(", ")}.` : "";
      lines.push(`- [${p.title.en}](${catalog.siteUrl}en/plugins/${p.slug}/): \`${p.package}@${p.npm.version}\`. ${p.summary.en}${deps}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** Returns Map<relativePath, string>. */
export function renderSite(catalog, data, { generatedAt, assetVersion = "0" }) {
  validateCatalog(catalog);
  for (const pkg of Object.values(data ?? {})) {
    ensureGifPosters(pkg?.assets);
  }
  const plugins = derive(catalog, data);
  const ctx = { catalog, plugins, generatedAt, assetVersion };
  const out = new Map();
  for (const lang of LANGS) {
    out.set(`${langPrefix(lang)}index.html`, homePage(ctx, lang));
    out.set(`${langPrefix(lang)}changelog/index.html`, changelogPage(ctx, lang));
    for (const p of plugins) out.set(`${langPrefix(lang)}plugins/${p.slug}/index.html`, detailPage(ctx, p, lang));
  }
  for (const p of plugins) {
    out.set(`assets/icons/${p.slug}.svg`, p.npm.icon ?? monogram(p));
    for (const [path, base64] of Object.entries(p.npm.assets ?? {})) out.set(assetFile(p.slug, path), Buffer.from(base64, "base64"));
  }
  out.set("assets/mark.svg", MARK);
  out.set("404.html", notFoundPage(ctx));
  out.set("plugins.json", pluginsJson(ctx));
  out.set("index.json", marketIndex(ctx));
  out.set("llms.txt", llmsTxt(ctx));
  out.set(".nojekyll", "");
  return out;
}
