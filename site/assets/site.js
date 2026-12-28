// Progressive enhancement only: copy buttons, the catalog filter and the
// category pills. Pages work without it.
(() => {
  const live = document.createElement("div");
  live.className = "sr-only";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");
  document.body.append(live);

  const ANNOUNCE_HOLD_MS = 150;
  const ANNOUNCE_CLEAR_MS = 20;
  const announceQueue = [];
  let announcing = false;

  function flushAnnouncements() {
    if (!announceQueue.length) {
      announcing = false;
      return;
    }
    announcing = true;
    const { message, lang } = announceQueue.shift();
    const write = () => {
      if (lang) live.lang = lang;
      else live.removeAttribute("lang");
      live.textContent = message;
      setTimeout(flushAnnouncements, ANNOUNCE_HOLD_MS);
    };
    if (live.textContent === message) {
      live.textContent = "";
      setTimeout(write, ANNOUNCE_CLEAR_MS);
    } else {
      write();
    }
  }

  function announce(message, lang = "") {
    announceQueue.push({ message, lang });
    if (!announcing) flushAnnouncements();
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      try {
        return Boolean(document.execCommand?.("copy"));
      } catch {
        return false;
      } finally {
        area.remove();
      }
    }
  }

  function bindCopy(button, getText) {
    const btnLang = button.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
    const btnZh = btnLang.startsWith("zh");
    const label = button.textContent;
    const done = button.dataset.done || (btnZh ? "已复制" : "Copied");
    const targetName = (button.getAttribute("aria-label") || label || "").trim();
    const subject = btnZh ? targetName.replace(/^复制\s*/, "") : targetName.replace(/^copy\s+/i, "");
    const doneMessage = subject ? (btnZh ? `${done}：${subject}` : `${done}: ${subject}`) : done;
    const failMessage = btnZh ? "复制失败，请手动选择文本" : "Copy failed; select the text manually";
    let timer;
    let latestAttempt = 0;
    button.addEventListener("click", async () => {
      const attempt = ++latestAttempt;
      const ok = await copyText(getText());
      if (attempt !== latestAttempt) return;
      button.textContent = ok ? done : label;
      button.classList.toggle("done", ok);
      announce(ok ? doneMessage : failMessage, btnLang);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (attempt !== latestAttempt) return;
        button.textContent = label;
        button.classList.remove("done");
      }, 1800);
    });
  }

  for (const button of document.querySelectorAll("button.copy[data-copy]")) bindCopy(button, () => button.dataset.copy);

  // Copy buttons for README code blocks, placed outside <pre> so scrolling does not shift the button.
  const readme = document.querySelector(".readme");
  if (readme) {
    const aboutTitle = readme.querySelector(":scope > h2#about-title.sr-only");
    const entries = [];
    const leafHeadingEls = new Map();
    const normalizeHeading = (text) => text.trim().replace(/\s+/g, " ");
    function walk(node, inheritedStack) {
      const stack = inheritedStack.slice();
      for (const child of node.children) {
        if (child === aboutTitle) continue;
        if (/^H[2-6]$/.test(child.tagName)) {
          const text = normalizeHeading(child.textContent);
          if (text) {
            const level = Number(child.tagName[1]);
            while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
            stack.push({ level, el: child, text });
          }
        } else if (child.tagName === "PRE") {
          const headingStack = stack.slice();
          entries.push({ pre: child, headingStack });
          if (headingStack.length) {
            const leaf = headingStack[headingStack.length - 1];
            const key = leaf.text.toLowerCase();
            if (!leafHeadingEls.has(key)) leafHeadingEls.set(key, new Set());
            leafHeadingEls.get(key).add(leaf.el);
          }
        } else {
          walk(child, stack);
        }
      }
    }
    walk(readme, []);

    const labelTotals = new Map();
    for (const entry of entries) {
      if (!entry.headingStack.length) {
        entry.headingLabel = "";
        entry.headingKey = "";
        continue;
      }
      const leaf = entry.headingStack[entry.headingStack.length - 1];
      const duplicatedLeaf = (leafHeadingEls.get(leaf.text.toLowerCase())?.size ?? 0) > 1;
      entry.headingLabel = duplicatedLeaf
        ? entry.headingStack.map((h) => h.text).join(" / ")
        : leaf.text;
      entry.headingKey = entry.headingLabel.toLowerCase();
      labelTotals.set(entry.headingKey, (labelTotals.get(entry.headingKey) ?? 0) + 1);
    }

    const labelSeen = new Map();
    for (const [index, { pre, headingLabel, headingKey }] of entries.entries()) {
      const preLang = pre.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
      const preZh = preLang.startsWith("zh");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "copy";
      button.textContent = preZh ? "复制" : "Copy";
      button.dataset.done = preZh ? "已复制" : "Copied";
      let ariaLabel;
      if (headingLabel) {
        const count = (labelSeen.get(headingKey) ?? 0) + 1;
        labelSeen.set(headingKey, count);
        const multi = labelTotals.get(headingKey) > 1;
        ariaLabel = preZh
          ? multi ? `复制「${headingLabel}」第 ${count} 个代码块` : `复制「${headingLabel}」代码块`
          : multi ? `Copy code block ${count} for ${headingLabel}` : `Copy code block for ${headingLabel}`;
      } else {
        ariaLabel = preZh ? `复制第 ${index + 1} 个代码块` : `Copy code block ${index + 1}`;
      }
      button.setAttribute("aria-label", ariaLabel);
      let wrap = pre.parentElement?.classList.contains("code-wrap") ? pre.parentElement : null;
      if (!wrap) {
        wrap = document.createElement("div");
        wrap.className = "code-wrap";
        pre.replaceWith(wrap);
        wrap.append(pre);
      }
      wrap.append(button);
      bindCopy(button, () => pre.querySelector("code")?.textContent ?? "");
    }
  }

  // Accessible GIF playback controls (per-GIF and page-level "Pause all animations").
  const gifFigures = [...document.querySelectorAll(".gif-player")];
  if (gifFigures.length) {
    const toggleAllBtn = document.querySelector(".gif-toggle-all");
    const reducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function updateButtonVisual(button, paused) {
      button.setAttribute("aria-pressed", String(paused));
      const label = paused ? button.dataset.labelPlay : button.dataset.labelPause;
      const aria = paused ? button.dataset.ariaPlay : button.dataset.ariaPause;
      const labelEl = button.querySelector(".gif-toggle-label");
      const iconEl = button.querySelector(".gif-toggle-icon");
      if (labelEl && label) labelEl.textContent = label;
      else if (label) button.textContent = label;
      if (iconEl) iconEl.textContent = paused ? "▶" : "❚❚";
      if (aria) button.setAttribute("aria-label", aria);
    }

    function setGifPaused(figure, paused) {
      const img = figure.querySelector("img[data-gif-src][data-poster-src]");
      const source = figure.querySelector("picture > source");
      const button = figure.querySelector("button.gif-toggle");
      if (!img || !button) return;
      const gifSrc = img.dataset.gifSrc;
      const posterSrc = img.dataset.posterSrc;
      figure.dataset.gifState = paused ? "paused" : "playing";
      if (source) {
        if (paused) {
          source.setAttribute("media", "(prefers-reduced-motion: reduce)");
          source.setAttribute("srcset", posterSrc);
        } else {
          source.setAttribute("media", "not all");
          source.setAttribute("srcset", gifSrc);
        }
      }
      img.setAttribute("src", paused ? posterSrc : gifSrc);
      updateButtonVisual(button, paused);
    }

    function syncToggleAll() {
      if (!toggleAllBtn) return;
      const allPaused = gifFigures.every((fig) => fig.dataset.gifState === "paused");
      updateButtonVisual(toggleAllBtn, allPaused);
    }

    for (const figure of gifFigures) {
      const button = figure.querySelector("button.gif-toggle");
      if (!button) continue;
      if (reducedMotion) setGifPaused(figure, true);
      button.addEventListener("click", () => {
        const nextPaused = figure.dataset.gifState !== "paused";
        setGifPaused(figure, nextPaused);
        syncToggleAll();
        const btnLang = button.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
        const msg = nextPaused ? button.dataset.statusPaused : button.dataset.statusPlaying;
        if (msg) announce(msg, btnLang);
      });
    }

    if (toggleAllBtn) {
      syncToggleAll();
      toggleAllBtn.addEventListener("click", () => {
        const nextPaused = toggleAllBtn.getAttribute("aria-pressed") !== "true";
        for (const figure of gifFigures) setGifPaused(figure, nextPaused);
        syncToggleAll();
        const btnLang = toggleAllBtn.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
        const msg = nextPaused ? toggleAllBtn.dataset.statusPaused : toggleAllBtn.dataset.statusPlaying;
        if (msg) announce(msg, btnLang);
      });
    }
  }

  // Only add scrollable containers to the Tab order when they actually overflow horizontally.
  const scrollables = [...document.querySelectorAll(".terminal, .table-wrap, .readme pre")];
  function syncScrollableFocus() {
    for (const el of scrollables) {
      if (el.scrollWidth > el.clientWidth) el.setAttribute("tabindex", "0");
      else el.removeAttribute("tabindex");
    }
  }
  if (scrollables.length) {
    syncScrollableFocus();
    window.addEventListener("resize", syncScrollableFocus);
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(syncScrollableFocus);
      for (const el of scrollables) observer.observe(el);
    }
  }

  // Catalog: text filter + category pills work together.
  const filter = document.querySelector(".filter");
  const input = document.getElementById("filter");
  if (!filter || !input) return;
  filter.hidden = false;
  const rows = [...document.querySelectorAll(".row[data-search]")];
  const shelves = [...document.querySelectorAll(".shelf")];
  const pills = [...document.querySelectorAll(".catnav a[data-category]")];
  const count = filter.querySelector(".count");
  const empty = document.querySelector(".empty");
  let category = "";

  function apply() {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const row of rows) {
      const match = (!category || row.dataset.category === category) && words.every((w) => row.dataset.search.includes(w));
      row.hidden = !match;
      if (match) shown++;
    }
    for (const shelf of shelves) shelf.hidden = !shelf.querySelector(".row:not([hidden])");
    for (const pill of pills) pill.setAttribute("aria-current", String(pill.dataset.category === category));
    count.textContent = shown === 1 ? count.dataset.single : count.dataset.template.replace("{n}", String(shown));
    empty.hidden = shown > 0;
  }

  input.addEventListener("input", apply);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && input.value) {
      input.value = "";
      apply();
    }
  });

  for (const pill of pills) {
    pill.addEventListener("click", (event) => {
      event.preventDefault();
      const next = pill.dataset.category;
      category = category === next ? "" : next;
      apply();
      if (category) document.getElementById(`cat-${category}`)?.scrollIntoView({ block: "start" });
    });
  }

  // Ctrl+K / Cmd+K focuses the filter without intercepting bare character keys.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    const key = typeof event.key === "string" ? event.key : "";
    const isK = /^[a-z]$/i.test(key) ? key.toLowerCase() === "k" : event.code === "KeyK";
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !isK) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) return;
    event.preventDefault();
    input.focus();
  });
})();
