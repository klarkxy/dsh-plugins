import type { uiZh } from './copy.ts'

/**
 * Widget-layer English strings the second component batch (#85) added, mapped
 * to the deep-view locale keys both copy tables define. client.tsx and
 * fence.tsx spread this into their own maps, so one table feeds the tool-card
 * surface and the inline fence surface alike.
 */
export const BATCH_TWO_VIEW_KEYS: Record<string, keyof typeof uiZh> = {
  Actions: 'actions',
  'Move {label} up': 'moveUp',
  'Move {label} down': 'moveDown',
  '{label} minimum': 'rangeMinimum',
  '{label} maximum': 'rangeMaximum',
  '{point} of {max}': 'ratingPoint',
  '{label} start': 'dateStart',
  '{label} end': 'dateEnd',
  Question: 'question',
  Gauge: 'gauge',
  Recommended: 'recommended',
  'Best for': 'bestFor',
  'Image unavailable': 'imageUnavailable',
  Comparison: 'comparison',
  Before: 'before',
  After: 'after',
  Option: 'option',
  Score: 'score',
  '{label} weight': 'criterionWeight',
  Best: 'best',
  Mon: 'weekdayMon',
  Tue: 'weekdayTue',
  Wed: 'weekdayWed',
  Thu: 'weekdayThu',
  Fri: 'weekdayFri',
  Sat: 'weekdaySat',
  Sun: 'weekdaySun',
  'Page {n} of {total}': 'pageOf',
  'Page {n}': 'page',
  Previous: 'previous',
  Next: 'next',
  Carousel: 'carousel',
  min: 'boxMin',
  q1: 'boxQ1',
  median: 'boxMedian',
  q3: 'boxQ3',
  max: 'boxMax',
  // Native component set (#80): the Mermaid card and the sankey/gantt table heads.
  Diagram: 'diagram',
  'Drawing the diagram…': 'diagramDrawing',
  'The diagram could not be drawn: {reason}': 'diagramFailed',
  source: 'sankeySource', target: 'sankeyTarget', value: 'value',
  label: 'ganttLabel', start: 'ganttStart', end: 'ganttEnd', detail: 'ganttDetail',
}
