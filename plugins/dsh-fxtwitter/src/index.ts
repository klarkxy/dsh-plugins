import type { Context } from '@deepseek-ai/cordis'
import { createFxTwitterTools } from './tools.ts'

export const name = '@klarkxy/dsh-fxtwitter'

/**
 * Register the six read-only FxTwitter tools against the host tool registry.
 * `ctx.inject(['tools'], ...)` waits for the tools service; each registration
 * effect unregisters its tool when the scope is disposed.
 */
export function apply(ctx: Context): void {
  const definitions = createFxTwitterTools()
  ctx.inject(['tools'], (scoped) => {
    for (const definition of definitions) {
      scoped.effect(() => scoped.tools.register(definition), `fxtwitter.register.${definition.name}`)
    }
  })
}
