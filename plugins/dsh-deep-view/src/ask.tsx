import { Fragment, useId, useRef, useState, type ReactNode } from 'react'
// The one "ask about this" entry point every interactive element shares: a
// real button with an accessible name, so pointer and keyboard reach the same
// follow-up. A surface without an ask handler renders nothing.
import { askName, type AskHandler, type FollowupElement } from './followup.ts'
import type { ViewT } from './ui.tsx'

export type AskButtonProps = {
  readonly ask: AskHandler | undefined
  readonly element: FollowupElement
  readonly t: ViewT
  readonly className?: string
}

export function AskButton({ ask, element, t, className }: AskButtonProps) {
  if (ask === undefined || element.label.trim() === '') return null
  return <button
    type="button"
    className={className === undefined ? 'dvui-ask' : 'dvui-ask ' + className}
    aria-label={askName(element, t)}
    onClick={() => { ask(element) }}
  >{t('Ask this')}</button>
}

// Keep the table's data columns intact. A single selected row owns the action.
// Preserve native links, keyboard navigation, and text selection in cells.
export function useRowFollowup(ask: AskHandler | undefined, t: ViewT, rows: unknown) {
  const [selected, setSelected] = useState<{ rows: unknown; index: number; label: string } | null>(null)
  const idPrefix = useId()
  const toggleRefs = useRef(new Map<number, HTMLButtonElement>())
  return (index: number, element: FollowupElement, cells: (toggle: ReactNode) => ReactNode, span: number, highlight = false) => {
    const enabled = !!ask && element.label.trim() !== ''
    const expanded = enabled && selected !== null && selected.rows === rows && selected.index === index && selected.label === element.label
    const actionId = `${idPrefix}-row-${index}`
    const toggle = () => setSelected(expanded ? null : { rows, index, label: element.label })
    const collapse = () => {
      setSelected(null)
      toggleRefs.current.get(index)?.focus()
    }
    const toggleButton = enabled ? <button
      ref={node => {
        if (node) toggleRefs.current.set(index, node)
        else toggleRefs.current.delete(index)
      }}
      type="button"
      className="dvui-row-toggle"
      aria-expanded={expanded}
      aria-controls={expanded ? actionId : undefined}
      aria-label={askName(element, t)}
      onClick={toggle}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !expanded) return
        event.preventDefault()
        event.stopPropagation()
        collapse()
      }}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4.5 2.5L8 6l-3.5 3.5" />
      </svg>
    </button> : null
    return <Fragment key={index}>
      <tr data-highlight={highlight || expanded || undefined} data-followup={enabled || undefined}
        onClick={enabled ? event => {
          if ((event.target as Element).closest('a,button,input,select,textarea,summary') || window.getSelection()?.isCollapsed === false) return
          toggle()
        } : undefined}>
        {cells(toggleButton)}
      </tr>
      {expanded && <tr id={actionId} className="dvui-row-action" onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        collapse()
      }}><td colSpan={span}>
        <AskButton ask={ask} element={element} t={t} />
      </td></tr>}
    </Fragment>
  }
}
