import type { Context } from '@deepseek-ai/cordis'
import { migrateFontPreferences, type FontRole, type FontTheme, type FontThemeSnapshot } from './preferences.ts'
import { Button, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { registerPluginPageSettings } from '@klarkxy/dsh-plugin-kit/client-utils'
import { createClientPluginLogger, installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import {
  CODE_FONT_PRESETS, CONVERSATION_FONT_SELECTOR, FONT_SIZE_SPECS,
  PLUGIN_NAME, UI_FONT_PRESETS,
  conversationFontDeclarations, createConversationFontStore, createFontSettingsStore,
  fontStackFor, fontTokenDeclarations, normalizeFontFamily,
  presetFor, systemFontLabel, uniqueSystemFonts,
  type ConversationFontStore, type FontGenericFamily, type FontPreset, type FontSettings,
  type FontSettingsStorage, type SystemFontFamily,
} from './contracts.ts'

export const name = 'dsh-font-client'
export const inject = ['slots', 'theme', 'locale'] as const

/** A cell inside a declared list slot: id + order, with priority deciding which
 * entry renders when several share one id (lowest wins). */
interface SettingsItemSpec {
  name: string
  id: string
  order: number
  priority?: number
}

type Client = {
  theme: FontTheme
  locale: { getSnapshot(): { active: string }; subscribe(fn: () => void): () => void }
  slots: {
    inject(key: string, callback: () => unknown): () => void
    register(spec: SettingsItemSpec, render: unknown): () => void
  }
  on(event: 'theme/change', listener: (snapshot: FontThemeSnapshot) => void): () => void
}

const COPY = {
  zh: {
    label: '字体',
    uiFont: '界面字体',
    conversationFont: '对话字体',
    codeFont: '代码字体',
    terminalFont: '终端字体',
    textSize: '字号大小',
    textSizeHelp: '仅影响会话内容的字号',
    codeSize: '代码字号',
    codeSizeHelp: '用于代码块、行内代码与工具输出',
    terminalSize: '终端字号',
    terminalSizeHelp: '用于侧栏终端',
    increaseSize: (label: string) => `增大${label}`,
    decreaseSize: (label: string) => `减小${label}`,
    sizeUnit: 'px',
    defaultOption: '默认',
    followUi: '跟随界面字体',
    customOption: '自定义…',
    customUiPlaceholder: '例如 "Microsoft YaHei", sans-serif',
    customConversationPlaceholder: '例如 "Source Han Serif SC", serif',
    customCodePlaceholder: '例如 "JetBrains Mono", monospace',
    customTerminalPlaceholder: '例如 "Cascadia Mono", monospace',
    uiHelp: '整个界面；自定义时输入完整字体栈，留空恢复默认。',
    conversationHelp: '对话消息和输入框；仅保存在当前浏览器。',
    codeHelp: '用于代码块、行内代码与工具输出。',
    terminalHelp: '用于侧栏终端。',
    loadFonts: '读取系统字体',
    reloadFonts: '重新读取系统字体',
    loadingFonts: '正在读取系统字体…',
    fontsLoaded: (count: number) => `已读取 ${count} 款系统字体。`,
    fontsPartial: '仅当前用户安装的字体可能缺失；可直接输入字体名。',
    fontsDenied: '无法读取系统字体，可直接输入字体名。',
    writeFailed: '字体设置未能保存，请重试。',
    systemGroup: '系统字体',
    resetFonts: '恢复默认字体',
    resetSizes: '恢复默认字号',
  },
  en: {
    label: 'Font',
    uiFont: 'Interface font',
    conversationFont: 'Conversation font',
    codeFont: 'Code font',
    terminalFont: 'Terminal font',
    textSize: 'Font size',
    textSizeHelp: 'Only affects conversation content',
    codeSize: 'Code font size',
    codeSizeHelp: 'Used for code blocks, inline code, and tool output',
    terminalSize: 'Terminal font size',
    terminalSizeHelp: 'Used for the sidebar terminal',
    increaseSize: (label: string) => `Increase ${label.toLowerCase()}`,
    decreaseSize: (label: string) => `Decrease ${label.toLowerCase()}`,
    sizeUnit: 'px',
    defaultOption: 'Default',
    followUi: 'Same as interface font',
    customOption: 'Custom…',
    customUiPlaceholder: 'e.g. "Microsoft YaHei", sans-serif',
    customConversationPlaceholder: 'e.g. "Source Han Serif SC", serif',
    customCodePlaceholder: 'e.g. "JetBrains Mono", monospace',
    customTerminalPlaceholder: 'e.g. "Cascadia Mono", monospace',
    uiHelp: 'Applies to all interface text. Enter a full font-family stack for a custom value; empty restores the default.',
    conversationHelp: 'Applies to messages and the composer. Saved in this browser only.',
    codeHelp: 'Used for code blocks, inline code, and tool output.',
    terminalHelp: 'Used for the sidebar terminal.',
    loadFonts: 'Load system fonts',
    reloadFonts: 'Reload system fonts',
    loadingFonts: 'Loading system fonts…',
    fontsLoaded: (count: number) => `${count} installed fonts loaded.`,
    fontsPartial: 'Fonts installed only for the current user may be missing; type a family name directly.',
    fontsDenied: 'System fonts are unavailable here; you can still type a font name.',
    writeFailed: 'The font setting could not be saved. Try again.',
    systemGroup: 'Installed fonts',
    resetFonts: 'Reset fonts',
    resetSizes: 'Reset font sizes',
  },
} as const

export function fontCopy(locale: 'zh' | 'en') {
  return COPY[locale]
}

/* The rows mirror the native Settings → General item geometry (16px padding,
 * 0.5px l2 hairline, 14/22 title over a 12/18 description, a 240px trailing
 * control) so the group reads like the General column — no card, no page
 * chrome. Everything visual still comes from the shared recipes and tokens.
 * The stepper renders the value alongside always-visible inline up/down
 * buttons inside the 36px pill, followed by the px unit label. */
const styles = `${officialUiCss('font-root')}
.font-root .font-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 16px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.font-root .font-row-text { flex: 1; display: flex; flex-direction: column; gap: 4px; min-width: 0; padding-right: 40px; }
.font-root .font-row-title { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); }
.font-root .font-row-desc { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.font-root .font-row-control { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.font-root .font-select { flex: 0 1 240px; width: auto; }
.font-root .font-custom { flex: 1 1 100%; }
.font-root .font-stepper { display: inline-flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 96px; height: 36px; padding: 0 6px 0 10px; position: relative; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); }
.font-root .font-stepper-value { min-width: 20px; text-align: center; font-variant-numeric: tabular-nums; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-sm); }
.font-root .font-stepper-unit { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-secondary); }
.font-root .font-stepper-arrows { display: inline-flex; align-items: center; gap: 4px; }
.font-root .font-stepper-arrow { min-width: 24px; min-height: 24px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: var(--dsw-radius-sm); background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 75%, transparent); color: var(--dsw-alias-label-primary); cursor: pointer; }
@media (hover:hover) { .font-root .font-stepper-arrow:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-1); } }
.font-root .font-stepper-arrow:disabled { color: var(--dsw-alias-label-caption); cursor: default; }
.font-root .font-stepper-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
/* The last row drops its hairline: the host's component list below the entry
 * already opens with its own top rule, and two rules would read as a seam. */
.font-root > :last-child, .font-root > :last-child > :last-child { border-bottom: none; }
@media (max-width: 767px) {
  .font-root .font-row-text { padding-right: 16px; }
  .font-root .font-select { flex: 0 1 auto; width: 240px; max-width: 100%; }
}
`

function readStorage(): FontSettingsStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

function useLocale(client: Client): 'zh' | 'en' {
  // A new subscribe function on every render would tear the host subscription
  // down and rebuild it each time the panel re-renders.
  const subscribe = useCallback((fn: () => void) => client.locale.subscribe(fn), [client])
  const getSnapshot = useCallback(() => (client.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? 'zh' : 'en') as 'zh' | 'en', [client])
  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    getSnapshot,
  )
}

function presetMode(value: string, presets: readonly FontPreset[]): string {
  return presetFor(value, presets)?.id ?? (value ? 'custom' : '')
}

/** One font-family row in the native compact shape: title and description on
 * the left, a preset picker on the trailing edge, the custom stack input
 * wrapping to a full line when the picker is on Custom. */
export function FontField(props: {
  label: string
  help: string
  value: string
  presets: readonly FontPreset[]
  locale: 'zh' | 'en'
  generic: FontGenericFamily
  systemFonts?: readonly SystemFontFamily[]
  defaultLabel: string
  customLabel: string
  customPlaceholder: string
  systemGroupLabel: string
  onCommit(value: string): void
}) {
  const labelId = useId()
  // undefined = not editing; the input otherwise shows the committed stack.
  const [draft, setDraft] = useState<string | undefined>(undefined)
  // With an empty (default) value nothing matches "custom" on its own, so the
  // choice itself must be remembered until a stack is committed.
  const [customOpen, setCustomOpen] = useState(false)
  const mode = customOpen ? 'custom' : presetMode(props.value, props.presets)

  function commitDraft() {
    if (draft === undefined) return
    const next = normalizeFontFamily(draft)
    setDraft(undefined)
    if (!next) setCustomOpen(false)
    if (next !== props.value) props.onCommit(next)
  }

  return <div className="font-row">
    <div className="font-row-text">
      <div className="font-row-title" id={labelId}>{props.label}</div>
      <div className="font-row-desc">{props.help}</div>
    </div>
    <div className="font-row-control">
      <select
        className="dsh-ui-select font-select"
        aria-labelledby={labelId}
        value={mode}
        onChange={event => {
          const id = event.target.value
          setDraft(undefined)
          if (id === 'custom') { setCustomOpen(true); return }
          setCustomOpen(false)
          if (id.startsWith('sys:')) { props.onCommit(fontStackFor(id.slice(4), props.generic)); return }
          const preset = props.presets.find(item => item.id === id)
          props.onCommit(preset ? preset.value : '')
        }}
      >
        <option value="">{props.defaultLabel}</option>
        {props.presets.map(preset => (
          <option key={preset.id} value={preset.id}>{preset.label[props.locale]}</option>
        ))}
        <option value="custom">{props.customLabel}</option>
        {props.systemFonts && props.systemFonts.length > 0 ? <optgroup label={props.systemGroupLabel}>
          {props.systemFonts.map(item => <option key={item.family} value={`sys:${item.family}`}>{systemFontLabel(item, props.locale)}</option>)}
        </optgroup> : null}
      </select>
    </div>
    {mode === 'custom' ? <span className="font-custom">
      <Input
        value={draft ?? props.value}
        placeholder={props.customPlaceholder}
        aria-label={props.label}
        onChange={event => setDraft(event.target.value)}
        onBlur={commitDraft}
        onKeyDown={event => { if (event.key === 'Enter') commitDraft() }}
      />
    </span> : null}
  </div>
}

/** One font-size row in the native stepper shape: title and description on the
 * left, a pill holding the focusable spinbutton value and always-visible inline
 * up/down buttons, and the px unit label after it. The displayed value follows
 * the persisted setting through the theme service, never the click echo, and
 * the controls clamp at the role's host bounds instead of asking the service to
 * reject an out-of-range write. */
export function FontSizeField(props: {
  label: string
  help: string
  role: FontRole
  value: number
  locale: 'zh' | 'en'
  increaseLabel: string
  decreaseLabel: string
  unit: string
  onCommit(role: FontRole, px: number): void
}) {
  const labelId = useId()
  const { min, max } = FONT_SIZE_SPECS[props.role]
  const [announcement, setAnnouncement] = useState('')
  const buttonTargetRef = useRef<{ role: FontRole; value: number; label: string; unit: string } | null>(null)

  useEffect(() => {
    const target = buttonTargetRef.current
    buttonTargetRef.current = null
    if (
      target
      && target.role === props.role
      && target.value === props.value
      && target.label === props.label
      && target.unit === props.unit
    ) {
      return
    }
    setAnnouncement('')
  }, [props.role, props.value, props.label, props.unit])

  function commitButtonStep(delta: 1 | -1) {
    const next = Math.min(max, Math.max(min, props.value + delta))
    if (next === props.value) return
    buttonTargetRef.current = { role: props.role, value: next, label: props.label, unit: props.unit }
    setAnnouncement(`${props.label} ${next} ${props.unit}`)
    props.onCommit(props.role, next)
  }

  function handleSpinbuttonKeyDown(event: React.KeyboardEvent<HTMLSpanElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    let next: number | undefined
    if (event.key === 'ArrowUp') next = Math.min(max, props.value + 1)
    else if (event.key === 'ArrowDown') next = Math.max(min, props.value - 1)
    else if (event.key === 'Home') next = min
    else if (event.key === 'End') next = max
    else return
    event.preventDefault()
    buttonTargetRef.current = null
    setAnnouncement('')
    if (next === props.value) return
    props.onCommit(props.role, next)
  }

  return <div className="font-row">
    <div className="font-row-text">
      <div className="font-row-title" id={labelId}>{props.label}</div>
      <div className="font-row-desc">{props.help}</div>
    </div>
    <div className="font-row-control">
      <div className="font-stepper" role="group" aria-labelledby={labelId}>
        <span
          className="font-stepper-value"
          role="spinbutton"
          tabIndex={0}
          aria-labelledby={labelId}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={props.value}
          aria-valuetext={`${props.value} ${props.unit}`}
          onKeyDown={handleSpinbuttonKeyDown}
        >
          {props.value}
        </span>
        <span className="font-stepper-arrows">
          <button
            type="button"
            className="font-stepper-arrow"
            aria-label={props.increaseLabel}
            disabled={props.value >= max}
            onClick={() => commitButtonStep(1)}
          >
            <IconChevronUpOutlineRegular size={12} />
          </button>
          <button
            type="button"
            className="font-stepper-arrow"
            aria-label={props.decreaseLabel}
            disabled={props.value <= min}
            onClick={() => commitButtonStep(-1)}
          >
            <IconChevronDownOutlineRegular size={12} />
          </button>
        </span>
        <span className="font-stepper-sr-only" aria-live="polite" aria-atomic="true">{announcement}</span>
      </div>
      <span className="font-stepper-unit">{props.unit}</span>
    </div>
  </div>
}

/** The plugin's own settings, rendered on its Plugins page (Settings tab):
 * every font control in one column — interface family, conversation family +
 * content size, code family + size, terminal family + size — followed by the
 * shared actions. It writes the same theme service entries the native General
 * font-size cell uses, so sizes and families stay in sync with any other writer
 * (keyboard zoom included). */
export function FontSettingsGroup(props: {
  client: Client
  conversation: ConversationFontStore
}) {
  const locale = useLocale(props.client)
  const text = COPY[locale]
  const { client, conversation } = props
  // Every subscribe/getSnapshot pair is memoized: useSyncExternalStore would
  // otherwise tear the host subscription down and rebuild it on every render.
  const subscribeTheme = useCallback((fn: () => void) => client.on('theme/change', () => fn()), [client])
  const readTheme = useCallback(() => client.theme.getTheme(), [client])
  const snapshot = useSyncExternalStore(subscribeTheme, readTheme, readTheme)
  const settings: FontSettings = { uiFont: snapshot.fontFamilies.text, codeFont: snapshot.fontFamilies.code }
  const terminalFont = snapshot.fontFamilies.terminal
  const subscribeConversation = useCallback((fn: () => void) => conversation.subscribe(fn), [conversation])
  const readConversation = useCallback(() => conversation.get(), [conversation])
  const conversationFont = useSyncExternalStore(subscribeConversation, readConversation, readConversation)
  // System font list is shared by the font fields: one permission prompt, one list.
  const [fontList, setFontList] = useState<{ state: 'idle' | 'loading' | 'ready' | 'denied'; families: readonly SystemFontFamily[] }>(
    { state: 'idle', families: [] },
  )
  // The in-flight guard is a ref, not the rendered state: two clicks inside one
  // render tick read the same closure, so a state guard would let both start an
  // enumeration — two permission prompts for one list.
  const loadingFontsRef = useRef(false)
  const [writeError, setWriteError] = useState(false)

  async function loadSystemFonts() {
    if (loadingFontsRef.current) return
    // Every click re-enumerates: fonts installed after the first read appear
    // on the next one (the button relabels to "reload" once a list exists).
    // Local Font Access API: Chromium-only and gated behind a permission
    // prompt; anything else (Firefox, Safari, denied permission, Electron
    // policy) falls through to the preset + manual-input flow unchanged.
    const query = (globalThis as { queryLocalFonts?: () => Promise<readonly unknown[]> }).queryLocalFonts
    if (typeof query !== 'function') {
      createClientPluginLogger(PLUGIN_NAME).debug('system-fonts.unsupported', 'Local Font Access API is not available in this browser.')
      setFontList({ state: 'denied', families: [] })
      return
    }
    loadingFontsRef.current = true
    setFontList(current => ({ state: 'loading', families: current.families }))
    try {
      const fonts = await query()
      const families = uniqueSystemFonts(fonts)
      createClientPluginLogger(PLUGIN_NAME).info('system-fonts.loaded', 'Loaded system font families.', { count: families.length })
      setFontList({ state: 'ready', families })
    } catch (error) {
      createClientPluginLogger(PLUGIN_NAME).warn('system-fonts.denied', 'System font enumeration was denied or failed.', error)
      setFontList(current => ({ state: 'denied', families: current.families }))
    } finally {
      loadingFontsRef.current = false
    }
  }

  // The theme service throws on a rejected value (a size outside the role's
  // bounds) and swallows a failed persistence write, so a write that does not
  // stick would otherwise leave the control silently unchanged.
  function writeTheme(write: () => void): boolean {
    try {
      write()
      setWriteError(false)
      return true
    } catch (error) {
      createClientPluginLogger(PLUGIN_NAME).warn('theme.write-failed', 'A font preference write was rejected.', error)
      setWriteError(true)
      return false
    }
  }

  function writeThemeBatch(writes: Array<() => void>) {
    let failed = false
    for (const write of writes) {
      try {
        write()
      } catch (error) {
        createClientPluginLogger(PLUGIN_NAME).warn('theme.write-failed', 'A font preference write was rejected.', error)
        failed = true
      }
    }
    setWriteError(failed)
  }

  function updateFamily(role: FontRole, value: string) {
    writeTheme(() => client.theme.setFontFamily(role, normalizeFontFamily(value)))
  }
  function updateSize(role: FontRole, px: number) {
    writeTheme(() => client.theme.setFontSize(role, px))
  }

  const sizeField = (role: FontRole, label: string, help: string) => (
    <FontSizeField
      label={label}
      help={help}
      role={role}
      value={snapshot.fontSizes[role]}
      locale={locale}
      increaseLabel={text.increaseSize(label)}
      decreaseLabel={text.decreaseSize(label)}
      unit={text.sizeUnit}
      onCommit={updateSize}
    />
  )

  return <div className="font-root" role="group" aria-label={text.label} data-testid="font-settings">
    <FontField
      label={text.uiFont}
      help={text.uiHelp}
      value={settings.uiFont}
      presets={UI_FONT_PRESETS}
      locale={locale}
      generic="sans-serif"
      systemFonts={fontList.families}
      defaultLabel={text.defaultOption}
      customLabel={text.customOption}
      customPlaceholder={text.customUiPlaceholder}
      systemGroupLabel={text.systemGroup}
      onCommit={value => updateFamily('text', value)}
    />
    <FontField
      label={text.conversationFont}
      help={text.conversationHelp}
      value={conversationFont}
      presets={UI_FONT_PRESETS}
      locale={locale}
      generic="sans-serif"
      systemFonts={fontList.families}
      defaultLabel={text.followUi}
      customLabel={text.customOption}
      customPlaceholder={text.customConversationPlaceholder}
      systemGroupLabel={text.systemGroup}
      onCommit={value => conversation.set(value)}
    />
    {sizeField('text', text.textSize, text.textSizeHelp)}
    <FontField
      label={text.codeFont}
      help={text.codeHelp}
      value={settings.codeFont}
      presets={CODE_FONT_PRESETS}
      locale={locale}
      generic="monospace"
      systemFonts={fontList.families}
      defaultLabel={text.defaultOption}
      customLabel={text.customOption}
      customPlaceholder={text.customCodePlaceholder}
      systemGroupLabel={text.systemGroup}
      onCommit={value => updateFamily('code', value)}
    />
    {sizeField('code', text.codeSize, text.codeSizeHelp)}
    <FontField
      label={text.terminalFont}
      help={text.terminalHelp}
      value={terminalFont}
      presets={CODE_FONT_PRESETS}
      locale={locale}
      generic="monospace"
      systemFonts={fontList.families}
      defaultLabel={text.defaultOption}
      customLabel={text.customOption}
      customPlaceholder={text.customTerminalPlaceholder}
      systemGroupLabel={text.systemGroup}
      onCommit={value => updateFamily('terminal', value)}
    />
    {sizeField('terminal', text.terminalSize, text.terminalSizeHelp)}
    <div className="font-row">
      <div className="font-row-text">
        {fontList.state === 'ready' ? <div className="font-row-desc" role="status">{text.fontsLoaded(fontList.families.length)}</div> : null}
        {fontList.state === 'ready' ? <div className="font-row-desc" role="status">{text.fontsPartial}</div> : null}
        {fontList.state === 'denied' ? <div className="font-row-desc" role="status">{text.fontsDenied}</div> : null}
        {writeError ? <div className="font-row-desc" role="status">{text.writeFailed}</div> : null}
      </div>
      <div className="font-row-control">
        <Button variant="outline" size="sm" disabled={fontList.state === 'loading'}
          onClick={() => { void loadSystemFonts() }}>
          {fontList.state === 'loading' ? text.loadingFonts : fontList.state === 'ready' ? text.reloadFonts : text.loadFonts}
        </Button>
        <Button variant="outline" size="sm" onClick={() => {
          writeThemeBatch([
            () => client.theme.setFontFamily('text', ''),
            () => client.theme.setFontFamily('code', ''),
            () => client.theme.setFontFamily('terminal', ''),
          ])
          conversation.set('')
        }}>{text.resetFonts}</Button>
        <Button variant="outline" size="sm" onClick={() => {
          writeThemeBatch([
            () => client.theme.setFontSize('text', FONT_SIZE_SPECS.text.default),
            () => client.theme.setFontSize('code', FONT_SIZE_SPECS.code.default),
            () => client.theme.setFontSize('terminal', FONT_SIZE_SPECS.terminal.default),
          ])
        }}>{text.resetSizes}</Button>
      </div>
    </div>
  </div>
}

export function apply(ctx: Context): void {
  const logger = installClientPluginLogger(ctx, PLUGIN_NAME)
  const client = ctx as unknown as Client & { effect: Context['effect'] }
  const store = createFontSettingsStore(readStorage())
  const conversation = createConversationFontStore(readStorage())
  migrateFontPreferences(client.theme, store, readStorage())
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const style = document.createElement('style')
    style.setAttribute('data-plugin', PLUGIN_NAME)
    style.textContent = styles
    document.head.appendChild(style)
    return () => style.remove()
  }, 'font.styles')
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const style = document.createElement('style')
    style.setAttribute('data-plugin', PLUGIN_NAME)
    style.setAttribute('data-font-role', 'conversation')
    document.head.appendChild(style)
    const write = () => {
      const sheet = style.sheet
      if (!sheet) return
      while (sheet.cssRules.length > 0) sheet.deleteRule(0)
      const declarations = conversationFontDeclarations(
        conversation.get(),
        fontTokenDeclarations(document.styleSheets ?? []),
      )
      if (declarations.length === 0) return
      try {
        sheet.insertRule(`${CONVERSATION_FONT_SELECTOR}{}`)
        const rule = sheet.cssRules[0] as CSSStyleRule
        for (const [name, value] of declarations) rule.style.setProperty(name, value)
      } catch (error) {
        logger.warn('conversation-font.rule-failed', 'Failed to apply conversation font CSS rule.', error)
      }
    }
    write()
    const unsubscribe = conversation.subscribe(write)
    return () => { unsubscribe(); style.remove() }
  }, 'font.conversation')
  // The settings live on this plugin's own Plugins page (the bundle page's
  // Settings tab); the helper renders the entry only while this bundle's page
  // is the open one and the bundle is enabled.
  ctx.effect(() => registerPluginPageSettings(ctx, { bundle: PLUGIN_NAME }, () => (
    <FontSettingsGroup client={client} conversation={conversation} />
  )), 'font.settings')
  // The plugin page carries the font-size setting, so the host's General row
  // must not show it a second time. A same-id entry at lower priority renders
  // nothing in the native cell's place: the native entry stays on the ledger
  // and renders again when the plugin unloads. This wait is not nested in any
  // other seat, so the shadow lives exactly as long as the plugin — for as long
  // as the host declares the General item list. Shadowing is the slot ledger's
  // own override semantics; the native entry is never touched.
  ctx.effect(() => client.slots.inject('settings.general.item', () => client.slots.register(
    { name: 'settings.general.item', id: 'font-size', order: 11, priority: -10 },
    () => null,
  )), 'font.general-shadow')
}
