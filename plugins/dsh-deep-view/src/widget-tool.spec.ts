import { describe, expect, it } from 'vitest'
import { assertObjectJsonSchema, projectToolSchema, validateJsonSchemaValue, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { apply, createShowWidgetTool } from './index.ts'
import { INLINE_HTML_MAX_CHARS, WIDGET_OWNER } from './contracts.ts'

function hostFixture(options: { roots?: boolean; existing?: string[] } = {}) {
  const agent = { id: 'session-test', session: { id: 'session-test', header: {} as Record<string, unknown> }, followup() {} }
  const warnings: string[] = []
  const registered = new Map<string, unknown>((options.existing ?? []).map(name => [name, { foreign: true }]))
  const host = {
    agents: { get: (id: string) => id === agent.id ? agent : undefined, roots: () => options.roots === false ? [] : [agent] },
    sessionController: { resolveAgent: async (id: string) => ({ agent: id === agent.id ? agent : undefined }) },
    sessions: { flush: async () => true },
    logger: { warn(message: string) { warnings.push(message) } },
    tools: {
      get: (name: string) => registered.get(name),
      register(definition: { name?: string }) {
        const name = definition.name ?? 'tool'
        registered.set(name, definition)
        return () => { registered.delete(name) }
      },
    },
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    skills: { register: () => () => {} },
    webServer: { register: () => () => {} },
    connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
  }
  const exec = { agent, callId: 'call-widget', signal: new AbortController().signal, concludeTurn() {} }
  const ctx = host as never as { effect(setup: () => unknown): void; provide(): void; on(): () => void; inject?: undefined }
  ctx.effect = setup => { setup() }
  ctx.provide = () => {}
  ctx.on = () => () => {}
  ctx.inject = undefined
  return { host: host as never, ctx: ctx as never, agent, warnings, registered, exec }
}
type Tool = { execute(args: unknown, exec: unknown): Promise<Record<string, unknown>>; output: { presentationMeta(args: unknown, value: unknown): unknown } }

describe('show_widget Host boundary', () => {
  it('exports a valid model-facing schema that requires the HTML body', () => {
    const { host } = hostFixture()
    const tool = createShowWidgetTool(host) as unknown as ToolDefinition
    const { parameters } = JSON.parse(JSON.stringify(projectToolSchema(tool, true)))
    assertObjectJsonSchema(parameters)
    expect(parameters.required).toEqual(['html'])
    expect(validateJsonSchemaValue(parameters, { html: '<p>x</p>' })).toEqual([])
    expect(validateJsonSchemaValue(parameters, { title: 'Demo', html: '<p>x</p>' })).toEqual([])
    for (const invalid of [{}, { title: 'x' }, { html: 3 }, { html: '<p>x</p>', title: {} }]) {
      expect(validateJsonSchemaValue(parameters, invalid).length).toBeGreaterThan(0)
    }
    expect(String(tool.description)).toContain('deepui-html')
  })

  it('rejects an empty, oversized or non-string body and a bad title', async () => {
    const { host, exec } = hostFixture()
    const tool = createShowWidgetTool(host) as unknown as Tool
    for (const args of [{}, { html: '' }, { html: '   ' }, { html: 42 }, { html: '<p>x</p>', title: 4 }, { html: '<p>x</p>', title: 't'.repeat(121) }]) {
      expect(await tool.execute(args, exec)).toMatchObject({ owner: WIDGET_OWNER, status: 'invalid' })
    }
    const oversized = await tool.execute({ html: 'x'.repeat(INLINE_HTML_MAX_CHARS + 1) }, exec)
    expect(oversized).toMatchObject({ status: 'invalid' })
    expect(String(oversized.summary)).toContain('show_canvas')
  })

  it('refuses sessions that are not a live root', async () => {
    const { host, agent, exec } = hostFixture({ roots: false })
    const tool = createShowWidgetTool(host) as unknown as Tool
    expect(await tool.execute({ html: '<p>x</p>' }, { ...exec, agent })).toMatchObject({ status: 'invalid' })
    expect(await tool.execute({ html: '<p>x</p>' }, { ...exec, agent: undefined })).toMatchObject({ status: 'invalid' })
  })

  it('mounts the card from the argument and replays it through presentationMeta', async () => {
    const { host, exec } = hostFixture()
    const tool = createShowWidgetTool(host) as unknown as Tool
    const value = await tool.execute({ title: 'Demo', html: '<div id="card">hi</div>' }, exec)
    expect(value).toMatchObject({ owner: WIDGET_OWNER, status: 'shown', title: 'Demo', html: '<div id="card">hi</div>' })
    expect(String(value.summary)).toContain('Inline sandboxed HTML card queued')
    expect(String(value.summary)).not.toContain('Static precheck diagnostics')
    expect(tool.output.presentationMeta({}, value)).toEqual({ owner: WIDGET_OWNER, title: 'Demo', html: '<div id="card">hi</div>' })
    expect(tool.output.presentationMeta({}, { owner: WIDGET_OWNER, status: 'invalid' })).toBeNull()
    expect(tool.output.presentationMeta({}, { owner: 'other', status: 'shown', html: '<p>x</p>' })).toBeNull()
  })

  it('does not claim the card scripts already ran', async () => {
    const { host, exec } = hostFixture()
    const tool = createShowWidgetTool(host) as unknown as Tool
    const value = await tool.execute({ html: '<div id="x"></div><script>document.getElementById("y").textContent="ok"</script>' }, exec)
    expect(value).toMatchObject({ status: 'shown' })
    expect(String(value.summary)).not.toContain('already ran')
    expect(String(value.summary)).toContain('Its scripts run when the client mounts the card')
    expect(String(value.summary)).toContain('only in the card error bar and not in this result')
  })
  it('reuses the static precheck and never echoes a redacted credential', async () => {
    const { host, exec } = hostFixture()
    const tool = createShowWidgetTool(host) as unknown as Tool
    const broken = await tool.execute({
      html: '<div><script>const broken = (;</script><svg><path d="M 0 10 L 50 30" stroke="red" /></svg></div>',
    }, exec)
    expect(broken).toMatchObject({ status: 'shown' })
    expect(String(broken.summary)).toContain('Static precheck diagnostics:')
    expect(String(broken.summary)).toContain('[error]')
    expect(String(broken.summary)).toContain('[warn]')
    expect(String(broken.summary)).toContain('show_widget again')

    const secret = 'sk-' + 'abcdefghijklmnopqrstuvwxyz123456'
    const leaky = await tool.execute({ html: `<p>${secret}</p>` }, exec)
    expect(leaky).toMatchObject({ status: 'shown' })
    expect(String(leaky.summary)).toContain('Potential hardcoded credential')
    expect(String(leaky.summary)).not.toContain(secret)
  })

  it('cancels when the turn is aborted before the card mounts', async () => {
    const { host, exec } = hostFixture()
    const tool = createShowWidgetTool(host) as unknown as Tool
    const controller = new AbortController()
    controller.abort()
    expect(await tool.execute({ html: '<p>x</p>' }, { ...exec, signal: controller.signal })).toMatchObject({ status: 'cancelled' })
  })

  it('registers once and stays out of the way of a foreign show_widget', async () => {
    const { ctx, registered } = hostFixture()
    await apply(ctx)
    expect(registered.has('show_widget')).toBe(true)
    const foreign = hostFixture({ existing: ['show_widget'] })
    await apply(foreign.ctx)
    expect(foreign.registered.get('show_widget')).toEqual({ foreign: true })
    expect(foreign.warnings.some(message => message.includes('show_widget'))).toBe(true)
  })
})
