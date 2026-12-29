// Deep View accent palette and motion tokens. Base surfaces/text still come
// from host --dsw-* tokens; these variables only carry accents, tones, chart
// series and motion. Values are adapted from Tailwind/Tremor palettes.
// Light hex is the default so a missing color-scheme cannot pick near-white
// fills on a dark host. JS tags `.dvui-root[data-dvui-scheme=dark]` from the
// host class, color-scheme, or --dsw-alias-bg-base luminance.
const lightPalette = `
  --dvui-flow-fg:#115693; --dvui-flow-bg:#e7f3ff; --dvui-flow-border:#bddbfa;
  --dvui-accent-fg:#2563eb; --dvui-accent-bg:#eff6ff; --dvui-accent-border:#bfdbfe;
  --dvui-good-fg:#047857; --dvui-good-bg:#ecfdf5; --dvui-good-border:#a7f3d0;
  --dvui-warn-fg:#b45309; --dvui-warn-bg:#fffbeb; --dvui-warn-border:#fde68a;
  --dvui-bad-fg:#be123c; --dvui-bad-bg:#fff1f2; --dvui-bad-border:#fecdd3;
  --dvui-info-fg:#0369a1; --dvui-info-bg:#f0f9ff; --dvui-info-border:#bae6fd;
  --dvui-neutral-fg:#475569; --dvui-neutral-bg:#f8fafc; --dvui-neutral-border:#cbd5e1;
  --dvui-chart-1:#3b82f6; --dvui-chart-2:#10b981; --dvui-chart-3:#8b5cf6; --dvui-chart-4:#f59e0b;
  --dvui-chart-5:#06b6d4; --dvui-chart-6:#ec4899; --dvui-chart-7:#84cc16; --dvui-chart-8:#d946ef;
`
const darkPalette = `
  --dvui-flow-fg:#aedaff; --dvui-flow-bg:#062f50; --dvui-flow-border:#144566;
  --dvui-accent-fg:#60a5fa; --dvui-accent-bg:rgba(30,58,138,.6); --dvui-accent-border:#1d4ed8;
  --dvui-good-fg:#34d399; --dvui-good-bg:rgba(6,78,59,.6); --dvui-good-border:#047857;
  --dvui-warn-fg:#fbbf24; --dvui-warn-bg:rgba(120,53,15,.6); --dvui-warn-border:#b45309;
  --dvui-bad-fg:#fb7185; --dvui-bad-bg:rgba(136,19,55,.6); --dvui-bad-border:#be123c;
  --dvui-info-fg:#38bdf8; --dvui-info-bg:rgba(12,74,110,.6); --dvui-info-border:#0369a1;
  --dvui-neutral-fg:#94a3b8; --dvui-neutral-bg:rgba(15,23,42,.6); --dvui-neutral-border:#334155;
  --dvui-chart-1:#60a5fa; --dvui-chart-2:#34d399; --dvui-chart-3:#a78bfa; --dvui-chart-4:#fbbf24;
  --dvui-chart-5:#22d3ee; --dvui-chart-6:#f472b6; --dvui-chart-7:#a3e635; --dvui-chart-8:#e879f9;
`
export const themeStyles = `
.dvui-root {
  color-scheme: light;
  ${lightPalette}
  --dvui-radius-card:16px; --dvui-radius-ctl:10px;
  --dvui-shadow-card:var(--dsw-elevation-soft);
  --dvui-ease-out:cubic-bezier(.16,1,.3,1); --dvui-ease-spring:cubic-bezier(.2,.8,.2,1);
  --dvui-dur-fast:160ms; --dvui-dur:200ms; --dvui-dur-slow:600ms;
}
.dvui-root[data-dvui-scheme=dark],
.dvui-root:is(.dark, [data-theme=dark], [data-color-scheme=dark]) {
  color-scheme: dark;
  ${darkPalette}
}
`
