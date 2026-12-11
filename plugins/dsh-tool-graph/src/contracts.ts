/** Package identity and the short labels the trajectory header speaks. */

export const PLUGIN_NAME = '@klarkxy/dsh-tool-graph'

/**
 * Shadow the shipped `conversation.chat.node` / `tool-call` occupant
 * (`ToolCallTree` registers at the default priority 0). Lowest priority renders.
 * The same priority would throw at load.
 */
export const TOOL_CALL_SLOT = 'conversation.chat.node'
export const TOOL_CALL_KEY = 'tool-call'
export const TOOL_CALL_PRIORITY = -10

export type CopyLocale = 'zh' | 'en'

export function copyLocale(active: string | undefined): CopyLocale {
  return active?.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export interface TrajectoryStats {
  readonly calls: number
  /** Side lanes drawn for overlapping calls, not the number of batches. */
  readonly parallelBranches: number
  readonly subagents: number
  readonly running: number
}

const COPY = {
  zh: {
    expand: '展开工具轨迹',
    collapse: '收起工具轨迹',
    graph: '工具轨迹',
    args: '参数',
    result: '结果',
    running: '运行中',
    failed: '失败',
    parallel: (count: number) => `${count} 路并行`,
    calls: (count: number) => `${count} 个调用`,
    subtasks: (count: number) => `${count} 个子任务`,
    empty: '没有可显示的工具调用',
    minimap: '轨迹缩略条',
  },
  en: {
    expand: 'Expand tool trajectory',
    collapse: 'Collapse tool trajectory',
    graph: 'Tool trajectory',
    args: 'Arguments',
    result: 'Result',
    running: 'Running',
    failed: 'Failed',
    parallel: (count: number) => count === 1 ? '1 parallel branch' : `${count} parallel branches`,
    calls: (count: number) => count === 1 ? '1 call' : `${count} calls`,
    subtasks: (count: number) => count === 1 ? '1 subtask' : `${count} subtasks`,
    empty: 'No tool call to show',
    minimap: 'Trajectory minimap',
  },
} as const

export function trajectoryCopy(locale: CopyLocale) {
  return COPY[locale]
}

/** One-line header. Zero counts stay off the line so a single call does not grow a badge. */
export function trajectorySummary(stats: TrajectoryStats, locale: CopyLocale): string {
  const copy = COPY[locale]
  const parts = [copy.calls(stats.calls)]
  if (stats.parallelBranches > 0) parts.push(copy.parallel(stats.parallelBranches))
  if (stats.subagents > 0) parts.push(copy.subtasks(stats.subagents))
  if (stats.running > 0) parts.push(copy.running)
  return parts.join(' · ')
}
