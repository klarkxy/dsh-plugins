// Progressive enhancement only: copy buttons, the catalog filter and the
// category pills. Pages work without it.
(() => {
  const zh = document.documentElement.lang.startsWith("zh");
  const live = document.createElement("div");
  live.className = "sr-only";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");
  document.body.append(live);

  let announceTimer;
  function announce(message) {
    clearTimeout(announceTimer);
    live.textContent = "";
    announceTimer = setTimeout(() => {
      live.textContent = message;
    }, 20);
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
    const label = button.textContent;
    const done = button.dataset.done || (zh ? "已复制" : "Copied");
    const targetName = (button.getAttribute("aria-label") || label || "").trim();
    const subject = zh ? targetName.replace(/^复制\s*/, "") : targetName.replace(/^copy\s+/i, "");
    const doneMessage = subject ? (zh ? `${done}：${subject}` : `${done}: ${subject}`) : done;
    const failMessage = zh ? "复制失败，请手动选择文本" : "Copy failed; select the text manually";
    let timer;
    button.addEventListener("click", async () => {
      const ok = await copyText(getText());
      button.textContent = ok ? done : label;
      button.classList.toggle("done", ok);
      announce(ok ? doneMessage : failMessage);
      clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = label;
        button.classList.remove("done");
      }, 1800);
    });
  }

  for (const button of document.querySelectorAll("button.copy[data-copy]")) bindCopy(button, () => button.dataset.copy);

  // Copy buttons and keyboard scrollability for README code blocks.
  const readme = document.querySelector(".readme");
  if (readme) {
    const entries = [];
    const headingTotals = new Map();
    let currentHeading = "";
    for (const el of readme.querySelectorAll("h2:not(#about-title), h3, h4, h5, h6, pre")) {
      if (el.tagName === "PRE") {
        entries.push({ pre: el, heading: currentHeading });
        if (currentHeading) headingTotals.set(currentHeading, (headingTotals.get(currentHeading) ?? 0) + 1);
      } else {
        currentHeading = el.textContent.trim();
      }
    }
    const headingSeen = new Map();
    for (const [index, { pre, heading }] of entries.entries()) {
      pre.setAttribute("tabindex", "0");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "copy";
      button.textContent = zh ? "复制" : "Copy";
      let ariaLabel;
      if (heading) {
        const count = (headingSeen.get(heading) ?? 0) + 1;
        headingSeen.set(heading, count);
        const multi = headingTotals.get(heading) > 1;
        ariaLabel = zh
          ? multi ? `复制「${heading}」第 ${count} 个代码块` : `复制「${heading}」代码块`
          : multi ? `Copy code block ${count} for ${heading}` : `Copy code block for ${heading}`;
      } else {
        ariaLabel = zh ? `复制第 ${index + 1} 个代码块` : `Copy code block ${index + 1}`;
      }
      button.setAttribute("aria-label", ariaLabel);
      pre.append(button);
      bindCopy(button, () => pre.querySelector("code")?.textContent ?? "");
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
