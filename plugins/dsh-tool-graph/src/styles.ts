/** Frameless trajectory. Every rule stays under `.tgr-root` so it cannot restyle the host. */
export const styles = `
.tgr-root { position: relative; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.tgr-root .tgr-toggle { display: flex; align-items: center; gap: 8px; width: 100%; margin: 0; padding: 2px 0; border: 0; background: transparent; color: inherit; text-align: start; cursor: pointer; }
.tgr-root .tgr-toggle:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.tgr-root .tgr-summary-text { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.tgr-root .tgr-mini { flex: none; overflow: visible; }
.tgr-root .tgr-frame { display: flex; align-items: stretch; gap: 6px; }
.tgr-root .tgr-scroll { position: relative; flex: 1; min-width: 0; }
.tgr-root .tgr-scroll[data-long="true"] { max-height: 26rem; overflow: auto; }
.tgr-root .tgr-rail { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.tgr-root .tgr-rows { list-style: none; margin: 0; padding: 0; position: relative; }
.tgr-root .tgr-row { margin: 0; min-height: 28px; }
.tgr-root .tgr-row-button { display: flex; align-items: baseline; gap: 8px; width: 100%; min-height: 28px; margin: 0; padding: 4px 0; border: 0; background: transparent; color: inherit; text-align: start; cursor: pointer; }
.tgr-root .tgr-row-button:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.tgr-root .tgr-name { flex: none; color: var(--dsw-alias-label-primary); }
.tgr-root .tgr-arg { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
.tgr-root .tgr-state { flex: none; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.tgr-root .tgr-state-error { color: var(--dsw-alias-label-error); }
.tgr-root .tgr-detail { margin: 0 0 6px; padding: 0; }
.tgr-root .tgr-detail-label { margin: 0 0 2px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.tgr-root .tgr-detail pre { margin: 0 0 6px; max-height: 12rem; overflow: auto; white-space: pre-wrap; word-break: break-word; font-family: var(--dsw-font-markdown-code-font-family, var(--ds-font-family-code)); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); }
.tgr-root .tgr-stroke { fill: none; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.tgr-root .tgr-glyph { stroke-width: 1.5; }
.tgr-root .tgr-ring { fill: none; }
.tgr-root .tgr-lane-0 { stroke: var(--dsw-alias-label-tertiary); fill: var(--dsw-alias-label-secondary); }
.tgr-root .tgr-lane-1 { stroke: var(--dsw-alias-brand-primary); fill: var(--dsw-alias-brand-primary); }
.tgr-root .tgr-lane-2 { stroke: var(--dsw-alias-state-success-primary); fill: var(--dsw-alias-state-success-primary); }
.tgr-root .tgr-lane-3 { stroke: var(--dsw-alias-state-warn-primary); fill: var(--dsw-alias-state-warn-primary); }
.tgr-root .tgr-stroke.tgr-lane-0,
.tgr-root .tgr-stroke.tgr-lane-1,
.tgr-root .tgr-stroke.tgr-lane-2,
.tgr-root .tgr-stroke.tgr-lane-3 { fill: none; }
.tgr-root .tgr-glyph-error { stroke: var(--dsw-alias-state-error-primary); fill: var(--dsw-alias-state-error-primary); }
.tgr-root .tgr-live { animation: tgr-flow 1.4s ease-in-out infinite alternate; }
.tgr-root .tgr-minimap { position: relative; flex: none; width: 10px; }
.tgr-root .tgr-minimap-spine { position: absolute; top: 0; bottom: 0; left: 4px; width: 1.5px; background: var(--dsw-alias-border-l2); }
.tgr-root .tgr-pip { position: absolute; left: 2px; width: 6px; height: 6px; margin-top: -3px; border-radius: 999px; background: var(--dsw-alias-label-tertiary); }
.tgr-root .tgr-pip.tgr-lane-1 { background: var(--dsw-alias-brand-primary); }
.tgr-root .tgr-pip.tgr-lane-2 { background: var(--dsw-alias-state-success-primary); }
.tgr-root .tgr-pip.tgr-lane-3 { background: var(--dsw-alias-state-warn-primary); }
.tgr-root .tgr-lens { position: absolute; left: 0; right: 0; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-mask-1); pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .tgr-root .tgr-live { animation: none; }
}
@keyframes tgr-flow { from { opacity: 0.4 } to { opacity: 1 } }
`
