import { describe, expect, it } from 'vitest'
import { apply, name } from './index.ts'
import { PLUGIN_NAME } from './contracts.ts'

describe('tool-graph server entry', () => {
  it('registers only the plugin logger and does not inject system prompts', () => {
    const sections: unknown[] = []
    expect(name).toBe(PLUGIN_NAME)
    apply({
      effect(run: () => () => void) { run() },
      systemPrompt: {
        section(section: unknown) { sections.push(section); return () => {} },
      },
      logger: { warn() {}, error() {} },
    } as never)
    expect(sections).toEqual([])
  })
})
