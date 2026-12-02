// Deep View accent palette and motion tokens. Base surfaces/text still come
// from host --dsw-* tokens; these variables only carry accents, tones, chart
// series, glows and motion. Values are adapted from Tailwind/Tremor palettes.
// light-dark() follows the host's inherited color-scheme rather than the OS.
export const themeStyles = `
.dvui-root {
  --dvui-accent-fg:light-dark(#2563eb,#60a5fa); --dvui-accent-bg:light-dark(#eff6ff,rgba(30,58,138,.6)); --dvui-accent-border:light-dark(#bfdbfe,#1d4ed8); --dvui-accent-glow:light-dark(rgba(59,130,246,.5),rgba(59,130,246,.7));
  --dvui-good-fg:light-dark(#059669,#34d399); --dvui-good-bg:light-dark(#ecfdf5,rgba(6,78,59,.6)); --dvui-good-border:light-dark(#a7f3d0,#047857); --dvui-good-glow:light-dark(rgba(16,185,129,.5),rgba(16,185,129,.7));
  --dvui-warn-fg:light-dark(#d97706,#fbbf24); --dvui-warn-bg:light-dark(#fffbeb,rgba(120,53,15,.6)); --dvui-warn-border:light-dark(#fde68a,#b45309); --dvui-warn-glow:light-dark(rgba(245,158,11,.5),rgba(245,158,11,.7));
  --dvui-bad-fg:light-dark(#e11d48,#fb7185); --dvui-bad-bg:light-dark(#fff1f2,rgba(136,19,55,.6)); --dvui-bad-border:light-dark(#fecdd3,#be123c); --dvui-bad-glow:light-dark(rgba(244,63,94,.5),rgba(244,63,94,.7));
  --dvui-info-fg:light-dark(#0284c7,#38bdf8); --dvui-info-bg:light-dark(#f0f9ff,rgba(12,74,110,.6)); --dvui-info-border:light-dark(#bae6fd,#0369a1); --dvui-info-glow:light-dark(rgba(14,165,233,.5),rgba(14,165,233,.7));
  --dvui-neutral-fg:light-dark(#475569,#94a3b8); --dvui-neutral-bg:light-dark(#f8fafc,rgba(15,23,42,.6)); --dvui-neutral-border:light-dark(#cbd5e1,#334155); --dvui-neutral-glow:light-dark(rgba(100,116,139,.5),rgba(100,116,139,.7));
  --dvui-chart-1:light-dark(#3b82f6,#60a5fa); --dvui-chart-2:light-dark(#10b981,#34d399); --dvui-chart-3:light-dark(#8b5cf6,#a78bfa); --dvui-chart-4:light-dark(#f59e0b,#fbbf24);
  --dvui-chart-5:light-dark(#06b6d4,#22d3ee); --dvui-chart-6:light-dark(#ec4899,#f472b6); --dvui-chart-7:light-dark(#84cc16,#a3e635); --dvui-chart-8:light-dark(#d946ef,#e879f9);
  --dvui-radius-card:14px; --dvui-radius-ctl:8px;
  --dvui-shadow-soft:light-dark(rgba(15,23,42,.05),rgba(0,0,0,.32)); --dvui-shadow-lift:light-dark(rgba(15,23,42,.08),rgba(0,0,0,.36)); --dvui-shadow-line:light-dark(rgba(15,23,42,.05),rgba(255,255,255,.04)); --dvui-shadow-inner:light-dark(rgba(255,255,255,0),rgba(255,255,255,.06));
  --dvui-shadow-card:0 1px 2px var(--dvui-shadow-soft),0 8px 24px var(--dvui-shadow-lift),inset 0 1px 0 var(--dvui-shadow-inner),0 0 0 .5px var(--dvui-shadow-line);
  --dvui-ease-out:cubic-bezier(.16,1,.3,1); --dvui-ease-spring:cubic-bezier(.34,1.56,.64,1);
  --dvui-dur-fast:160ms; --dvui-dur:240ms; --dvui-dur-slow:600ms;
}
`
