import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { apply, inject, name } from './index.ts'
import { TOOL_NAMES } from './tools.ts'

function createFakeContext() {
  const registered = new Map<string, ToolDefinition>()
  const effectLabels: string[] = []
  const disposeEffects: Array<() => void> = []
  const host = {
    effect(run: () => (() => void) | void, label: string) {
      effectLabels.push(label)
      const dispose = run()
      if (typeof dispose === 'function') disposeEffects.push(dispose)
      return () => { if (typeof dispose === 'function') dispose() }
    },
    tools: {
      register(definition: ToolDefinition) {
        registered.set(definition.name, definition)
        return () => { registered.delete(definition.name) }
      },
    },
  }
  return { host, registered, effectLabels, disposeEffects }
}

describe('plugin entry', () => {
  it('declares inject [tools] and registers all six read-only tools through ctx.effect', () => {
    expect(inject).toEqual(['tools'])
    const fake = createFakeContext()
    apply(fake.host as never)
    expect(name).toBe('@klarkxy/dsh-fxtwitter')
    expect([...fake.registered.keys()].sort()).toEqual([...TOOL_NAMES].sort())
    expect(fake.effectLabels).toEqual([...TOOL_NAMES].map(toolName => `fxtwitter.register.${toolName}`))
    expect(fake.disposeEffects).toHaveLength(6)
    for (const definition of fake.registered.values()) {
      expect((definition as unknown as { hostEffect?: string }).hostEffect).toBe('read-only')
    }
    for (const dispose of fake.disposeEffects) dispose()
    expect(fake.registered.size).toBe(0)
  })

  it('registers definitions with required parameters and readable renders', () => {
    const fake = createFakeContext()
    apply(fake.host as never)
    const expectRequired = (toolName: string, key: string) => {
      const definition = fake.registered.get(toolName)!
      const parameters = definition.parameters as { required?: string[] }
      expect(parameters.required ?? []).toContain(key)
    }
    for (const toolName of ['x_post', 'x_thread', 'x_conversation']) expectRequired(toolName, 'target')
    for (const toolName of ['x_profile', 'x_user_media', 'x_user_articles']) expectRequired(toolName, 'handle')
    for (const definition of fake.registered.values()) {
      expect(definition.output.schema).toEqual({ type: 'object', additionalProperties: true })
      expect(definition.output.render({}, { text: 'ok' } as never)).toEqual([{ type: 'text', text: 'ok' }])
    }
  })
})
