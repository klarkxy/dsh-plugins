import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { compileDeepUi, parseDeepUi } from './parser.ts'
import { resolve, viewScope } from './core/index.js'
import { DEEP_VIEW_POLICY, DEEP_VIEW_PROMPT } from './prompt.ts'
import { DEEP_VIEW_SKILL } from './skill.ts'

const examples = (text: string) => [...text.matchAll(/```deepui\n([\s\S]*?)\n```/g)].map(match => match[1]!)

describe('model-facing Deep View protocols', () => {
  it.each([
    ['direct prompt', DEEP_VIEW_PROMPT],
    ['reference skill', DEEP_VIEW_SKILL],
  ])('compiles every example in the %s through the real reply parser', (_name, text) => {
    const bodies = examples(text)
    expect(bodies.length).toBeGreaterThanOrEqual(3)
    for (const body of bodies) {
      const compiled = compileDeepUi(body)
      expect(compiled, body).toMatchObject({ state: 'complete' })
      const reply = `Explanation\n\n\`\`\`deepui\n${body}\n\`\`\`\n\nSource and caveat`
      const parts = parseDeepUi(reply)
      expect(parts.map(part => part.kind)).toEqual(['markdown', 'view', 'markdown'])
      expect(parts[0]!.text).toContain('Explanation')
      expect(parts[2]!.text).toContain('Source and caveat')
    }
  })

  it('documents no optional DSL argument in front of a required one', () => {
    const tick = String.fromCharCode(96)
    const rows = [DEEP_VIEW_PROMPT, DEEP_VIEW_SKILL]
      .flatMap(text => text.split('\n'))
      .filter(line => line.startsWith('| ' + tick))
    expect(rows.length).toBeGreaterThan(20)
    for (const row of rows) {
      const signature = row.split(tick)[1] ?? ''
      const inside = signature.slice(signature.indexOf('(') + 1, signature.lastIndexOf(')'))
      const params = inside.split(',').map(part => part.trim()).filter(Boolean)
      const optional = params.findIndex(part => part.endsWith('?'))
      const required = params.findIndex(part => !part.endsWith('?'))
      if (optional !== -1 && required !== -1) expect(optional, row).toBeGreaterThan(required)
    }
  })
  it('keeps the always-injected prompt lean and avoids duplicating it inside the skill', () => {
    expect(DEEP_VIEW_PROMPT.length).toBeLessThan(16_000)
    expect(DEEP_VIEW_SKILL).not.toContain(DEEP_VIEW_PROMPT)
    expect(DEEP_VIEW_SKILL).not.toContain('### When to reach for Deep View')
  })
  it('tells the model that an image source may be a workspace path', () => {
    expect(DEEP_VIEW_SKILL).toContain('relative image path inside the workspace')
    expect(DEEP_VIEW_SKILL).toContain('beforeAfter' + String.fromCharCode(96) + ' still takes https only')
  })
  it('keeps canvas visual and motion rules in the on-demand skill only', () => {
    for (const expected of ['Canvas visual and motion discipline', 'prefers-reduced-motion: reduce', 'tabular-nums', '140–240ms', '`transition: all`', 'WCAG AA', 'segmented toggle']) {
      expect(DEEP_VIEW_SKILL).toContain(expected)
    }
    expect(DEEP_VIEW_PROMPT).toContain('before writing a Tier 2 or Tier 3 card, load the `deep-view` skill')
    for (const unexpected of ['tabular-nums', 'prefers-reduced-motion', 'Canvas visual and motion discipline']) {
      expect(DEEP_VIEW_PROMPT).not.toContain(unexpected)
    }
  })

  it('routes the inline HTML card tier between the zero-script cards and show_canvas', () => {
    for (const text of [DEEP_VIEW_PROMPT, DEEP_VIEW_SKILL]) {
      expect(text).toContain('deepui-html')
      expect(text).toContain('show_widget')
    }
    expect([...DEEP_VIEW_PROMPT.matchAll(/\*\*[^*]*\([^)]*Tier (\d)/g)].map(match => Number(match[1]))).toEqual([1, 2, 3])
    expect(DEEP_VIEW_PROMPT).toContain('runs once after the fence closes')
    // The fence streams; a tool argument cannot be drawn before its result arrives.
    expect(DEEP_VIEW_PROMPT).toContain('a tool argument cannot be drawn before its result arrives')
    expect(DEEP_VIEW_SKILL).toContain('Inline HTML card rules')
    // The sandbox runtime SDK and the preset stylesheet are announced where the
    // card is written, while their reference stays in the on-demand skill.
    expect(DEEP_VIEW_PROMPT).toContain('The sandboxed page already carries `window.dv` and a preset stylesheet')
    expect(DEEP_VIEW_PROMPT).toContain('load the `deep-view` skill for the SDK and component reference')
    expect(DEEP_VIEW_SKILL).toContain('Sandbox runtime SDK')
    expect(DEEP_VIEW_SKILL).toContain('dv-btn')
  })

  it('keeps the inline card example script parseable', () => {
    const bodies = [...DEEP_VIEW_PROMPT.matchAll(/```deepui-html\n([\s\S]*?)\n```/g)].map(match => match[1]!)
    expect(bodies.length).toBeGreaterThan(0)
    const scripts = bodies.flatMap(body => [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]!))
    expect(scripts.length).toBeGreaterThan(0)
    for (const code of scripts) expect(() => new Script(code)).not.toThrow()
  })

  it('limits the streaming claim to the fence and states the two size limits separately', () => {
    expect(DEEP_VIEW_POLICY).toContain('write the HTML fragment in a ```deepui-html fence and the card grows in place while you write it')
    expect(DEEP_VIEW_POLICY).toContain('`show_widget` mounts the same card once the tool result returns')
    expect(DEEP_VIEW_POLICY).not.toContain('(or call `show_widget`) and the card grows in place')

    expect(DEEP_VIEW_SKILL).toContain('a ```deepui-html fence renders the HTML that has arrived while you write it')
    expect(DEEP_VIEW_SKILL).toContain('`show_widget` mounts the card when its result returns and runs its scripts once at that mount')
    expect(DEEP_VIEW_SKILL).toContain('`XMLHttpRequest` and remote `@import` are blocked silently, with no report')
    expect(DEEP_VIEW_SKILL).not.toContain('and surface in its error bar')

    const packageDir = fileURLToPath(new URL('../', import.meta.url))
    const zh = readFileSync(`${packageDir}README.md`, 'utf8')
    const en = readFileSync(`${packageDir}README.en.md`, 'utf8')
    for (const text of [zh, en]) {
      expect(text).toContain('131072')
      expect(text).not.toContain('128 KiB')
    }
    expect(zh).toContain('不是 UTF-8 字节')
    expect(en).toContain('not UTF-8 bytes')
  })
  it('stops recommending the deprecated components, the JSON form and the inline canvas surface', () => {
    for (const text of [DEEP_VIEW_PROMPT, DEEP_VIEW_SKILL]) {
      for (const name of ['confirm', 'form', 'explore']) {
        expect(text, name).not.toMatch(new RegExp('`' + name + '`'))
      }
      for (const call of ['Confirm(', 'Form(', 'Field(', 'Explore(']) {
        expect(text, call).not.toContain(call)
      }
      // The JSON form is no longer recommended: no JSON example and no JSON node protocol.
      for (const body of examples(text)) expect(body.trim().startsWith('{'), body).toBe(false)
      for (const jsonProp of ['"type":"', '"multi"', '"allowCustom"']) {
        expect(text, jsonProp).not.toContain(jsonProp)
      }
      // The inline show_canvas surface and its workspace-file cache are no longer recommended.
      expect(text).not.toContain('.dsh/deep-view/')
      expect(text).not.toContain('surface: "inline"')
      // Only the standard fence tags are taught.
      expect(text).not.toMatch(/```(?:deep-ui|deep_ui|deepview|deep-view|deep_view)/)
      // The recommended replacements stay.
      expect(text).toContain('actions')
      expect(text).toContain('submit')
    }
    expect(DEEP_VIEW_PROMPT).toContain('{multi: true}')
    const packageDir = fileURLToPath(new URL('../', import.meta.url))
    for (const readme of ['README.md', 'README.en.md']) {
      const text = readFileSync(`${packageDir}${readme}`, 'utf8')
      for (const name of ['confirm', 'form', 'explore']) {
        expect(text, `${readme} ${name}`).not.toMatch(new RegExp('`' + name + '`'))
      }
      expect(text, readme).not.toContain('.dsh/deep-view/')
      expect(text, readme).not.toContain('surface: "inline"')
    }
  })
  it('provides comparison and architecture examples without loading a skill', () => {
    const views = examples(DEEP_VIEW_PROMPT).map(body => compileDeepUi(body))
    const types = views.flatMap(result => result.state === 'complete' ? [result.shown.view.type] : [])
    expect(types).toContain('table')
    expect(types).toContain('flow')
  })

  it('documents the Deep View Lang tool argument and statement patches in the prompt and both READMEs', () => {
    for (const text of [DEEP_VIEW_PROMPT, DEEP_VIEW_SKILL]) {
      expect(text).toContain('Deep View Lang string')
      expect(text).toContain('only the statements that changed')
    }
    const packageDir = fileURLToPath(new URL('../', import.meta.url))
    const zh = readFileSync(`${packageDir}README.md`, 'utf8')
    const en = readFileSync(`${packageDir}README.en.md`, 'utf8')
    expect(zh).toContain('deepui-lang')
    expect(zh).toContain('只发送变化的语句')
    expect(en).toContain('deepui-lang')
    expect(en).toContain('only the statements that changed')
  })

  it('recalculates the directly supplied estimate with changed local inputs', () => {
    const compiled = examples(DEEP_VIEW_PROMPT).map(body => compileDeepUi(body))
      .find(result => result.state === 'complete' && result.shown.view.type === 'stack')
    expect(compiled?.state).toBe('complete')
    if (compiled?.state !== 'complete') throw new Error('Missing valid local estimate example')
    const view = compiled.shown.view
    const metric = view.children?.find(node => node.type === 'metric')
    expect(metric).toBeDefined()
    expect(resolve(metric!.value, viewScope(view))).toBe(20)
    expect(resolve(metric!.value, viewScope(view, { quantity: 3 }))).toBe(30)
    // Local input changes must not turn a display into a direct-answer request.
    expect(compiled.shown.interactive).toBe(false)
  })
})

const JSON_EXAMPLES = [
  '{"title":"执行架构对比","view":{"type":"table","columns":[{"key":"option","label":"方案"},{"key":"execution","label":"执行位置"},{"key":"needs","label":"运行条件"}],"rows":[["本地进程","宿主机工作区","Node.js 运行时"],["远程服务","独立容器集群","网络连通与鉴权凭据"]]}}',
  // The flow node carries "id":"root" because the deepui-lang form names it after its statement.
  '{"title":"请求调用链","view":{"type":"flow","id":"root","nodes":[{"id":"client","label":"客户端","detail":"发起请求","tone":"accent"},{"id":"gateway","label":"API 网关","detail":"鉴权与限流"},{"id":"worker","label":"执行节点","detail":"异步任务","tone":"success","emphasis":true}],"edges":[{"source":"client","target":"gateway","label":"HTTPS"},{"source":"gateway","target":"worker","label":"RPC 调度","tone":"accent","flow":"forward"}]}}',
  '{"title":"资源估算","view":{"type":"stack","children":[{"type":"row","children":[{"type":"slider","id":"quantity","label":"实例数量","min":1,"max":100,"step":1,"value":2,"unit":"台"},{"type":"number","id":"price","label":"单台月费","min":0,"max":10000,"step":1,"value":10,"unit":"元"}]},{"type":"metric","label":"预计月度总计","value":{"=":"quantity * price"},"tone":"accent"}]}}',
]

describe('deepui-lang prompt examples', () => {
  it('compiles every deepui-lang example to a complete card', () => {
    const bodies = [...examples(DEEP_VIEW_PROMPT), ...examples(DEEP_VIEW_SKILL)].filter(body => /^[A-Za-z_]\w*\s*=/.test(body.trim()))
    expect(bodies.length).toBeGreaterThanOrEqual(7)
    for (const body of bodies) expect(compileDeepUi(body), body).toMatchObject({ state: 'complete' })
  })

  it('compiles the three prompt examples to the same cards as their JSON versions', () => {
    const bodies = examples(DEEP_VIEW_PROMPT)
    expect(bodies).toHaveLength(3)
    bodies.forEach((body, index) => {
      const fromLang = compileDeepUi(body)
      const fromJson = compileDeepUi(JSON_EXAMPLES[index]!)
      expect(fromLang.state, body).toBe('complete')
      expect(fromJson.state).toBe('complete')
      expect(fromLang.state === 'complete' && fromLang.shown).toEqual(fromJson.state === 'complete' && fromJson.shown)
    })
  })
})

describe('component review protocol text', () => {
  it('names the constraints the validator enforces on the reviewed props', () => {
    const tick = String.fromCharCode(96)
    // deltaTone takes its own three values, not the metric tone set.
    expect(DEEP_VIEW_PROMPT).toContain(tick + 'deltaTone' + tick + ' itself takes only ' + tick + 'good' + tick + ', ' + tick + 'bad' + tick + ' or ' + tick + 'neutral' + tick)
    // A group id has to be a safe identifier, so a hyphen or a Chinese id is refused.
    expect(DEEP_VIEW_PROMPT).toContain('a group ' + tick + 'id' + tick + ' must match ' + tick + '[A-Za-z_][A-Za-z0-9_]*' + tick)
    // highlightRows is a 0-based data-row index.
    expect(DEEP_VIEW_PROMPT).toContain('marks rows by their 0-based data-row index')
    // A funnel or histogram series starts at zero.
    expect(DEEP_VIEW_SKILL).toContain('series takes values from 0 up')
    // A target line and an annotation need a value axis.
    expect(DEEP_VIEW_PROMPT).toContain('Both need a value axis')
  })

  it('names every chart kind the runtime accepts', () => {
    const tick = String.fromCharCode(96)
    // The kind list has to name sparkline and every extended kind.
    expect(DEEP_VIEW_PROMPT).toContain(tick + 'scatter' + tick + ' and ' + tick + 'sparkline' + tick)
    expect(DEEP_VIEW_PROMPT).toContain(tick + 'funnel' + tick + ', ' + tick + 'waterfall' + tick + ', ' + tick + 'histogram' + tick + ', ' + tick + 'boxplot' + tick)
    expect(DEEP_VIEW_PROMPT).toContain(tick + 'radar' + tick + ', ' + tick + 'heatmap' + tick + ', ' + tick + 'sankey' + tick + ', ' + tick + 'gantt' + tick)
  })

  it('names every control whose id a submit collects', () => {
    const tick = String.fromCharCode(96)
    expect(DEEP_VIEW_SKILL).toContain(tick + 'rank' + tick + ', ' + tick + 'range' + tick + ', ' + tick + 'rating' + tick + ', ' + tick + 'date' + tick + ', ' + tick + 'likert' + tick)
    expect(DEEP_VIEW_SKILL).toContain(tick + 'map' + tick + ', ' + tick + 'calendar' + tick + ', scatter ' + tick + 'chart' + tick)
  })
  it('names the real field names a scatter interval answer uses', () => {
    const tick = String.fromCharCode(96)
    expect(DEEP_VIEW_SKILL).toContain(tick + '{day: [1, 3], cost: [10, 40]}' + tick)
    expect(DEEP_VIEW_SKILL).toContain('never the literal keys ' + tick + 'xKey' + tick + ' / ' + tick + 'yKey' + tick)
  })
})
