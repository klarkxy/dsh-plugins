/** Frameless trajectory. Every rule stays under `.tgr-root` so it cannot restyle the host. */
export const styles = `
.tgr-root {
  --_lane-0-stroke: color-mix(in srgb, var(--dsw-alias-label-tertiary) 52%, transparent);
  --_lane-0-node: var(--dsw-alias-label-tertiary);
  --_lane-1: var(--dsw-alias-state-business-primary);
  --_lane-2: color-mix(in oklab, var(--dsw-alias-state-business-primary) 64%, var(--dsw-alias-state-error-primary));
  --_lane-3: color-mix(in oklab, var(--dsw-alias-state-business-primary) 58%, var(--dsw-alias-state-success-primary));
  --_bg: var(--dsw-alias-bg-base);
  position: relative;
  color: var(--dsw-alias-label-primary);
  font-size: var(--dsh-content-font-size-secondary);
  line-height: 20px;
}
.tgr-root .tgr-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.tgr-root .tgr-rail { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.tgr-root .tgr-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tgr-root .tgr-row {
  position: relative;
  margin: 0;
  min-width: 0;
  min-height: calc(24px + var(--dsh-content-font-delta));
}
.tgr-root .tgr-native-host { position: relative; min-width: 0; }
.tgr-root .tgr-row[data-native][data-parallel] .tgr-native-host > .tgr-parallel {
  position: absolute;
  top: calc((24px + var(--dsh-content-font-delta) - 18px) / 2);
  inset-inline-end: 0;
  pointer-events: none;
}
.tgr-root .tgr-row[data-native][data-parallel] [data-disclosure-header] {
  padding-inline-end: 5.5em;
}
.tgr-root .tgr-row-button {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: calc(24px + var(--dsh-content-font-delta));
  margin: 0;
  padding: 0 2px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: var(--dsh-content-font-size-secondary);
  line-height: calc(24px + var(--dsh-content-font-delta));
  text-align: start;
  cursor: pointer;
  transition: color 100ms ease;
}
.tgr-root .tgr-row-button:hover { color: var(--dsw-alias-label-secondary); }
.tgr-root .tgr-row-button:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.tgr-root .tgr-row[data-open] .tgr-row-button { color: var(--dsw-alias-label-secondary); }
.tgr-root .tgr-name { flex: none; font-weight: 400; color: inherit; }
.tgr-root .tgr-sep {
  flex: none;
  width: 2px;
  height: 2px;
  border-radius: 1px;
  margin: 0 8px;
  background: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary));
}
.tgr-root .tgr-arg { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; }
.tgr-root .tgr-meta { flex: none; display: inline-flex; align-items: center; gap: 6px; margin-inline-start: auto; }
.tgr-root .tgr-diff-add,
.tgr-root .tgr-diff-remove {
  flex: none;
  font-size: 11px;
  line-height: 16px;
  font-family: var(--dsw-font-markdown-code-font-family, var(--ds-font-family-code));
  font-variant-numeric: tabular-nums;
}
.tgr-root .tgr-diff-add { color: var(--dsw-alias-state-success-primary); }
.tgr-root .tgr-diff-remove { color: var(--dsw-alias-state-error-primary); }
.tgr-root .tgr-parallel {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--_lane-1) 12%, transparent);
  color: var(--_lane-1);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.tgr-root .tgr-state {
  flex: none;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--_lane-1);
}
.tgr-root .tgr-state-queued { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); }
.tgr-root .tgr-state-error {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-label-error, var(--dsw-alias-state-error-primary));
  font-size: 11px;
  font-weight: 500;
}
.tgr-root .tgr-chevron {
  flex: none;
  width: 12px;
  height: 12px;
  color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary));
  opacity: 0;
  transition: opacity 120ms ease, transform 140ms ease;
}
.tgr-root .tgr-row-button:hover .tgr-chevron,
.tgr-root .tgr-row-button:focus-visible .tgr-chevron { opacity: 0.7; }
.tgr-root .tgr-row[data-open] .tgr-chevron { opacity: 0.8; transform: rotate(90deg); }

.tgr-root .tgr-detail {
  margin: 4px 0 4px 4px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
}
.tgr-root .tgr-detail > * + * { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.tgr-root .tgr-error-line {
  margin: 0;
  padding: 10px 16px;
  color: var(--dsw-alias-state-error-primary);
  font-family: var(--dsw-font-markdown-code-font-family, var(--ds-font-family-code));
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.tgr-root .tgr-detail-section { margin: 0; padding: 12px 16px; }
.tgr-root .tgr-detail-label {
  margin: 0 0 4px;
  font-size: 11px;
  line-height: 16px;
  font-weight: 400;
  color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary));
}
.tgr-root .tgr-detail-inline-label { margin-right: 10px; font-size: 12px; color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); }
.tgr-root .tgr-detail-text { margin: 0; padding: 10px 16px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.tgr-root .tgr-detail-note { margin: 0; padding: 8px 16px; font-size: 11.5px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.tgr-root .tgr-block {
  margin: 0;
  padding: 0;
  max-height: 224px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--dsw-font-markdown-code-font-family, var(--ds-font-family-code));
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.tgr-root .tgr-block:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.tgr-root .tgr-block div { min-height: 18px; }
.tgr-root .tgr-line-add {
  padding: 0 6px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  color: var(--dsw-alias-state-success-primary);
}
.tgr-root .tgr-line-remove {
  padding: 0 6px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.tgr-root .tgr-line-mute { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); }
.tgr-root .tgr-more {
  display: inline-flex;
  align-items: center;
  min-width: 24px;
  min-height: 24px;
  margin: 6px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-state-business-primary);
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.tgr-root .tgr-more:hover { text-decoration: underline; }
.tgr-root .tgr-more:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.tgr-root .tgr-chips { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0; padding: 10px 16px; }
.tgr-root .tgr-chip {
  display: inline-flex;
  align-items: baseline;
  max-width: 100%;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--dsw-font-markdown-code-font-family, var(--ds-font-family-code));
  font-size: 12px;
  line-height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tgr-root .tgr-chip-key { margin-right: 6px; font-family: inherit; color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); }
.tgr-root .tgr-kv { margin: 0; font-size: 12px; line-height: 18px; }
.tgr-root .tgr-kv-row { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 10px; }
.tgr-root .tgr-kv-row + .tgr-kv-row { margin-top: 3px; }
.tgr-root .tgr-kv-row dt { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); }
.tgr-root .tgr-kv-row dd { margin: 0; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }

.tgr-root .tgr-stroke { fill: none; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.tgr-root .tgr-stroke.tgr-lane-0 { stroke: var(--_lane-0-stroke); }
.tgr-root .tgr-stroke.tgr-lane-1 { stroke: color-mix(in srgb, var(--_lane-1) 68%, transparent); }
.tgr-root .tgr-stroke.tgr-lane-2 { stroke: color-mix(in srgb, var(--_lane-2) 68%, transparent); }
.tgr-root .tgr-stroke.tgr-lane-3 { stroke: color-mix(in srgb, var(--_lane-3) 68%, transparent); }

.tgr-root .tgr-glyph {
  stroke: var(--_bg);
  stroke-width: 2.5;
  stroke-linejoin: round;
  paint-order: stroke fill;
}
.tgr-root .tgr-glyph.tgr-lane-0 { fill: var(--_lane-0-node); }
.tgr-root .tgr-glyph.tgr-lane-1 { fill: var(--_lane-1); }
.tgr-root .tgr-glyph.tgr-lane-2 { fill: var(--_lane-2); }
.tgr-root .tgr-glyph.tgr-lane-3 { fill: var(--_lane-3); }
.tgr-root .tgr-glyph.tgr-glyph-live { fill: var(--_lane-1); }
.tgr-root .tgr-glyph.tgr-glyph-error { fill: var(--dsw-alias-state-error-primary); }
.tgr-root .tgr-glyph-queued { fill: var(--_bg); stroke: var(--_lane-0-node); stroke-width: 1.5; }

.tgr-root .tgr-ring-knockout { fill: var(--_bg); stroke: none; }
.tgr-root .tgr-ring { fill: var(--_bg); stroke-width: 1.5; }
.tgr-root .tgr-ring.tgr-lane-0 { stroke: var(--_lane-0-node); }
.tgr-root .tgr-ring.tgr-lane-1 { stroke: var(--_lane-1); }
.tgr-root .tgr-ring.tgr-lane-2 { stroke: var(--_lane-2); }
.tgr-root .tgr-ring.tgr-lane-3 { stroke: var(--_lane-3); }
.tgr-root .tgr-ring.tgr-glyph-live { stroke: var(--_lane-1); }
.tgr-root .tgr-ring.tgr-glyph-error { stroke: var(--dsw-alias-state-error-primary); }

.tgr-root .tgr-glyph-core { stroke: none; }
.tgr-root .tgr-glyph-core.tgr-lane-0 { fill: var(--_lane-0-node); }
.tgr-root .tgr-glyph-core.tgr-lane-1 { fill: var(--_lane-1); }
.tgr-root .tgr-glyph-core.tgr-lane-2 { fill: var(--_lane-2); }
.tgr-root .tgr-glyph-core.tgr-lane-3 { fill: var(--_lane-3); }
.tgr-root .tgr-glyph-core.tgr-glyph-live { fill: var(--_lane-1); }
.tgr-root .tgr-glyph-core.tgr-glyph-error { fill: var(--dsw-alias-state-error-primary); }

.tgr-root .tgr-pulse {
  fill: none;
  stroke-width: 1.5;
  transform-box: fill-box;
  transform-origin: center;
  animation: tgr-pulse 1.8s ease-out infinite;
}
.tgr-root .tgr-pulse.tgr-lane-0,
.tgr-root .tgr-pulse.tgr-glyph-live { stroke: var(--_lane-1); }
.tgr-root .tgr-pulse.tgr-lane-1 { stroke: var(--_lane-1); }
.tgr-root .tgr-pulse.tgr-lane-2 { stroke: var(--_lane-2); }
.tgr-root .tgr-pulse.tgr-lane-3 { stroke: var(--_lane-3); }
.tgr-root .tgr-pulse.tgr-glyph-error { stroke: var(--dsw-alias-state-error-primary); }

@media (prefers-reduced-motion: reduce) {
  .tgr-root .tgr-row-button,
  .tgr-root .tgr-name,
  .tgr-root .tgr-chevron { transition: none; }
  .tgr-root .tgr-pulse { animation: none; opacity: 0.45; }
}
@media (forced-colors: active) {
  .tgr-root {
    --_lane-0-stroke: CanvasText;
    --_lane-0-node: CanvasText;
    --_lane-1: CanvasText;
    --_lane-2: CanvasText;
    --_lane-3: CanvasText;
    --_bg: Canvas;
  }
  .tgr-root .tgr-detail { border-color: CanvasText; }
  .tgr-root .tgr-block:focus-visible,
  .tgr-root .tgr-more:focus-visible { outline-color: Highlight; }
  .tgr-root .tgr-more { color: ButtonText; }
  .tgr-root .tgr-glyph.tgr-glyph-error,
  .tgr-root .tgr-glyph-core.tgr-glyph-error { fill: CanvasText; }
  .tgr-root .tgr-ring.tgr-glyph-error,
  .tgr-root .tgr-pulse.tgr-glyph-error { stroke: CanvasText; }
}
@keyframes tgr-pulse {
  0% { opacity: 0.65; transform: scale(0.85); }
  100% { opacity: 0; transform: scale(1.65); }
}
`
