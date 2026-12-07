// Popover for text selected in the assistant reply, rendered through the
// host's 'conversation.chat.text-interaction' surface: the host owns the
// gesture, eligibility and placement, this component owns the three follow-up
// actions and the shared composer draft confirmation.
import { useState } from 'react'
import type { ComposerActions, InputSnapshot } from './draft.ts'
import { ComposerDraftChoice, useComposerDraftFill } from './draft-fill.tsx'
import { SELECTION_ACTIONS, selectionFollowup, type SelectionAction } from './followup.ts'

/** Registry id of this plugin's text gesture; also the key of its surface. */
export const SELECTION_INTERACTION_ID = 'deep-view-followup'

/** The part of one host gesture this plugin reads. */
export type SelectionGesture = { trigger: string; hasSelection: boolean; readText(): string | null }

/** Admit a gesture only when it carries text the user actually selected. */
export function admitsSelection(request: SelectionGesture): boolean {
  if (request.trigger !== 'selection' && request.trigger !== 'contextmenu') return false
  const text = request.readText()
  return text !== null && text.trim() !== ''
}

const ACTION_LABEL_KEYS: Record<SelectionAction, string> = {
  explain: 'followupExplainLabel',
  draw: 'followupDrawLabel',
  example: 'followupExampleLabel',
}

export type SelectionPopoverProps = {
  readonly dismiss: () => void
  readonly readText: () => string | null
  readonly clearSelection: () => void
  readonly inputActions?: ComposerActions
  readonly useInput?: <T>(selector: (snapshot: InputSnapshot) => T, equal?: (left: T, right: T) => boolean) => T
  readonly t: (key: string, params?: Record<string, unknown>) => string
}

export function SelectionPopover(props: SelectionPopoverProps) {
  const input = props.useInput?.(value => value) ?? { draft: '', phase: 'plain' as const }
  const fill = useComposerDraftFill(input, props.inputActions)
  const [failed, setFailed] = useState(false)
  const close = () => {
    props.clearSelection()
    props.dismiss()
  }
  const choose = (action: SelectionAction) => {
    const text = selectionFollowup(action, props.readText() ?? '', props.t)
    if (text === undefined) {
      props.dismiss()
      return
    }
    const outcome = fill.request(text)
    if (outcome === 'filled') close()
    else if (outcome === 'conflict') setFailed(false)
    else if (outcome === 'rejected') setFailed(true)
  }
  const resolve = (replace: boolean) => {
    if (fill.resolve(replace)) close()
    else setFailed(true)
  }
  const failure = failed ? <p className="dvui-tool-error" role="alert">{props.t('fillFailed')}</p> : null
  // A pending choice replaces the actions: the host surface is sized for one row.
  if (fill.pending !== undefined) return <div className="dvui-root dvui-selection">
    <ComposerDraftChoice
      t={props.t}
      onReplace={() => { resolve(true) }}
      onAppend={() => { resolve(false) }}
      onCancel={() => { fill.cancel(); props.dismiss() }}
    />
    {failure}
  </div>
  return <div className="dvui-root dvui-selection" role="group" aria-label={props.t('followupActions')}>
    {SELECTION_ACTIONS.map(action => <button
      key={action}
      type="button"
      className="dvui-selection-action"
      // Keeping the pointer from collapsing the selection lets readText answer at click time.
      onPointerDown={event => { event.preventDefault() }}
      onClick={() => { choose(action) }}
    >{props.t(ACTION_LABEL_KEYS[action])}</button>)}
    {failure}
  </div>
}
