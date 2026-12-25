import type { uiZh } from './copy.ts'
import type { ViewT } from './ui.tsx'

export type UiKey = keyof typeof uiZh

/**
 * Unified English-key -> Deep View locale-key table shared by tool cards
 * (`client.tsx`) and inline Markdown fences (`fence.tsx`).
 */
export const VIEW_KEYS: Record<string, UiKey> = {
  Copy: 'copy',
  Copied: 'copied',
  Footnotes: 'footnotes',
  Chart: 'chart',
  'Chart options': 'chartOptions',
  'View as chart': 'viewAsChart',
  'View as table': 'viewAsTable',
  'Copy data': 'copyData',
  'Chart {n}': 'chartNumber',
  Value: 'value',
  Series: 'series',
  View: 'view',
  Sources: 'sources',
  Progress: 'progress',
  'Your answer': 'yourAnswer',
  'Local preview only; this card does not send an answer.': 'local',
  Options: 'options',
  Submit: 'submit',
  Cancel: 'cancel',
  Confirm: 'confirm',
  Send: 'send',
  Selected: 'selected',
  'Other…': 'otherPlaceholder',
  'Type your own…': 'customOptionPlaceholder',
  Expand: 'expand',
  Collapse: 'collapse',
  sending: 'sending',
  filling: 'filling',
  filled: 'filled',
  fillFailed: 'fillFailed',
  fillDraft: 'fillDraft',
  waitingDock: 'waitingDock',
  expired: 'expired',
  dismissFailed: 'dismissFailed',
  'Dismiss view': 'dismissView',
  draftConflict: 'draftConflict',
  replaceDraft: 'replaceDraft',
  appendDraft: 'appendDraft',
  'Fill composer': 'fillDraft',
  Steps: 'steps',
  'Composing interface…': 'composing',
  'Point values': 'pointValues',
  'Node graph': 'nodeGraph',
  'Select a node': 'selectNode',
  'tone.neutral': 'toneNeutral',
  'tone.accent': 'toneAccent',
  'tone.success': 'toneSuccess',
  'tone.warn': 'toneWarn',
  'tone.bad': 'toneBad',
  '{n} selected: {values}': 'selectedValues',
  'Click points to select; double-click to clear': 'scatterPointHint',
  'Data: {n} rows': 'dataRows',
  'Showing {shown} of {n} rows': 'dataTruncated',
  Map: 'map',
  'Map marker': 'mapMarker',
  'Zoom in': 'zoomIn',
  'Zoom out': 'zoomOut',
  'Reset bearing to north': 'resetBearing',
  'Map is unavailable in this environment.': 'mapUnavailable',
  'Map failed to load.': 'mapFailed',
  'You can still pick a location below.': 'mapFallback',
  Locations: 'locations',
  'Image unavailable': 'imageUnavailable',
  Tabs: 'tabs',
  Details: 'details',
  Trend: 'trend',
  'Segmented bar': 'segmentedBar',
  '{percent}% of {target}': 'attainment',
  'About {label} in {title} ({detail}):': 'followupTitleDetail',
  'About {label} in {title}:': 'followupTitle',
  'About {label} ({detail}):': 'followupDetail',
  'About {label}:': 'followupPlain',
  'Ask this': 'askThis',
  'Ask about {label}': 'askAbout',
  'Copy as Markdown table': 'copyMarkdown',
  'Copy failed': 'copyFailed',
  'This card has no table data to copy.': 'copyEmpty',
  'Legacy component card': 'legacyCard',
  'This card uses a retired component and is shown as a read-only summary.': 'legacyNotice',
  'View original source': 'legacySource',
  rising: 'trendRising',
  falling: 'trendFalling',
  flat: 'trendFlat',
  'Trend: {direction}, from {start} to {end}, range {min} to {max}': 'trendSummary',
  'Viewport controls': 'viewportControls',
  'Pan left': 'panLeft',
  'Pan right': 'panRight',
  'Pan up': 'panUp',
  'Pan down': 'panDown',
  'Reset view': 'resetView',
  'Connected edges': 'connectedEdges',
  'Move {label} left': 'moveLeft',
  'Move {label} right': 'moveRight',
  'Move {label} up': 'moveUp',
  'Move {label} down': 'moveDown',
  'Math plane': 'mathPlane',
  'Point controls': 'pointControls',
}

/** Build a widget-layer translator over the host's scoped `t(localeKey, params)`. */
export function createViewT(
  t: (key: string, params?: Record<string, unknown>) => string,
  fallbackOnUntranslated = false,
): ViewT {
  return (key, params) => {
    const mapped = VIEW_KEYS[key]
    if (!mapped) return key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    const translated = t(mapped, params)
    if (fallbackOnUntranslated && translated === mapped) {
      return key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    }
    return translated
  }
}
