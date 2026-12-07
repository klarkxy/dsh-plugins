// Reusable host-side helper for putting text into the composer without ever
// sending it: an empty draft is filled directly, a draft that already exists
// asks the user whether to replace or append. The sandbox runtime SDK
// (`dv.ask`) and any later caller share this one state machine instead of
// re-implementing the confirmation.
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { fillComposerDraft, type ComposerActions, type InputSnapshot } from './draft.ts'

/**
 * What one fill request did: filled an empty draft, asked first, was refused,
 * or found another confirmation still waiting for the user.
 */
export type DraftFillOutcome = 'filled' | 'conflict' | 'rejected' | 'pending'

export type ComposerDraftFill = {
  /** Fill an empty composer, or ask before touching an existing draft. Never sends. */
  request(text: string): DraftFillOutcome
  /** Apply the pending text once the user chose replace (true) or append (false). */
  resolve(replace: boolean): boolean
  /** Drop the pending text without touching the composer. */
  cancel(): void
  /** The text waiting for the user's replace/append choice. */
  readonly pending: string | undefined
}

/**
 * Composer fill state machine for one surface.
 * @param input - current composer snapshot; a non-plain phase refuses every write.
 * @param actions - composer actions, absent when the surface cannot reach the composer.
 * @returns the request/resolve/cancel handles and the text awaiting a choice.
 */
export function useComposerDraftFill(input: InputSnapshot, actions: ComposerActions | undefined): ComposerDraftFill {
  const [pending, setPending] = useState<string | undefined>()
  const pendingRef = useRef<string | undefined>(undefined)
  const inputRef = useRef(input)
  const actionsRef = useRef(actions)
  inputRef.current = input
  actionsRef.current = actions
  const request = useCallback((text: string): DraftFillOutcome => {
    const currentActions = actionsRef.current
    const currentInput = inputRef.current
    if (!currentActions || currentInput.phase !== 'plain') return 'rejected'
    // The confirmation on screen still owns the composer: swapping its text
    // would make replace / append write something the user never confirmed.
    if (pendingRef.current !== undefined) return 'pending'
    if (currentInput.draft.trim() !== '') {
      pendingRef.current = text
      setPending(text)
      return 'conflict'
    }
    return fillComposerDraft(currentInput, currentActions, text, false) ? 'filled' : 'rejected'
  }, [])
  const resolve = useCallback((replace: boolean): boolean => {
    const queued = pendingRef.current
    if (queued === undefined) return false
    pendingRef.current = undefined
    setPending(undefined)
    return fillComposerDraft(inputRef.current, actionsRef.current, queued, replace)
  }, [])
  const cancel = useCallback(() => {
    pendingRef.current = undefined
    setPending(undefined)
  }, [])
  return { request, resolve, cancel, pending }
}

export type ComposerDraftChoiceProps = {
  readonly t: (key: string, params?: Record<string, unknown>) => string
  readonly onReplace: () => void
  readonly onAppend: () => void
  readonly onCancel: () => void
}

/** The replace / append / cancel confirmation shown while a fill waits for the user. */
export function ComposerDraftChoice(props: ComposerDraftChoiceProps): ReactNode {
  return <div className="dvui-draft-choice" role="group" aria-label={props.t('draftConflict')}>
    <p>{props.t('draftConflict')}</p>
    <div className="dvui-actions">
      <Button variant="primary" onClick={props.onReplace}>{props.t('replaceDraft')}</Button>
      <Button onClick={props.onAppend}>{props.t('appendDraft')}</Button>
      <Button onClick={props.onCancel}>{props.t('cancel')}</Button>
    </div>
  </div>
}
