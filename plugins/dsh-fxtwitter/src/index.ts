import type { Context } from '@deepseek-ai/cordis'
import { createFxTwitterTools, type FxTwitterToolDefinition } from './tools.ts'

export const name = '@klarkxy/dsh-fxtwitter'
export const inject = ['tools']

interface FxTwitterHost {
  tools: {
    register(definition: FxTwitterToolDefinition): () => void
  }
  effect(execute: () => () => void, label: string): unknown
}

/**
 * Register the six read-only FxTwitter tools against the host tool registry.
 * `inject` waits for the tools service; each registration effect unregisters
 * its tool when the scope is disposed.
 */
export function apply(ctx: Context & FxTwitterHost): void {
  for (const definition of createFxTwitterTools()) {
    ctx.effect(() => ctx.tools.register(definition), `fxtwitter.register.${definition.name}`)
  }
}
