import { Fragment, useState, type ReactNode } from 'react'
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
  return (index: number, element: FollowupElement, cells: ReactNode, span: number, highlight = false) => {
    const enabled = !!ask && element.label.trim() !== ''
    const expanded = enabled && selected !== null && selected.rows === rows && selected.index === index && selected.label === element.label
    const toggle = () => setSelected(expanded ? null : { rows, index, label: element.label })
    return <Fragment key={index}>
      <tr data-highlight={highlight || expanded || undefined} tabIndex={enabled ? 0 : undefined}
        aria-expanded={enabled ? expanded : undefined}
        onClick={enabled ? event => {
          if ((event.target as Element).closest('a,button,input,select,textarea,summary') || window.getSelection()?.isCollapsed === false) return
          toggle()
        } : undefined}
        onKeyDown={enabled ? event => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Escape') setSelected(null)
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          if (!event.repeat) toggle()
        } : undefined}>
        {cells}
      </tr>
      {expanded && <tr className="dvui-row-action"><td colSpan={span}>
        <AskButton ask={ask} element={element} t={t} />
      </td></tr>}
    </Fragment>
  }
}
