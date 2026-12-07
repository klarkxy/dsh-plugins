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
