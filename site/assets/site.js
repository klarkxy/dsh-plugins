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
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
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
    button.addEventListener("click", async () => {
      const ok = await copyText(getText());
      button.textContent = ok ? done : label;
      button.classList.toggle("done", ok);
      announce(ok ? doneMessage : failMessage, btnLang);
      clearTimeout(timer);
      timer = setTimeout(() => {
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
    const headingTotals = new Map();
    function walk(node, inheritedHeading) {
      let currentHeading = inheritedHeading;
      for (const child of node.children) {
        if (child === aboutTitle) continue;
        if (/^H[2-6]$/.test(child.tagName)) {
          if (child.textContent.trim()) currentHeading = child;
        } else if (child.tagName === "PRE") {
          entries.push({ pre: child, headingEl: currentHeading });
          if (currentHeading) headingTotals.set(currentHeading, (headingTotals.get(currentHeading) ?? 0) + 1);
        } else {
          walk(child, currentHeading);
        }
      }
    }
    walk(readme, null);

    const headingSeen = new Map();
    for (const [index, { pre, headingEl }] of entries.entries()) {
      const preLang = pre.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
      const preZh = preLang.startsWith("zh");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "copy";
      button.textContent = preZh ? "复制" : "Copy";
      button.dataset.done = preZh ? "已复制" : "Copied";
      let ariaLabel;
      if (headingEl) {
        const heading = headingEl.textContent.trim();
        const count = (headingSeen.get(headingEl) ?? 0) + 1;
        headingSeen.set(headingEl, count);
        const multi = headingTotals.get(headingEl) > 1;
        ariaLabel = preZh
          ? multi ? `复制「${heading}」第 ${count} 个代码块` : `复制「${heading}」代码块`
          : multi ? `Copy code block ${count} for ${heading}` : `Copy code block for ${heading}`;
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
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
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
