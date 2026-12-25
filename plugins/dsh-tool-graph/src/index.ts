import type { Context } from '@deepseek-ai/cordis'
import { installPluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { PLUGIN_NAME } from './contracts.ts'

export const name = PLUGIN_NAME

/**
 * The trajectory is drawn entirely in the client. Nothing here injects prompts,
 * executes tools, or writes sessions.
 */
export function apply(ctx: Context): void {
  installPluginLogger(ctx, PLUGIN_NAME, { forwardHostWarnError: false })
}
