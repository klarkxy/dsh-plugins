// Context text for the two ways a Deep View surface hands the user a follow-up:
// the "ask about this" entry on an interactive element and the popover on text
// selected in a reply. Both builders are pure and length-bounded, so one click
// can never flood the composer.
import type { ViewT } from './ui.tsx'

/** Hard ceiling of one element follow-up, guaranteed by the per-part caps below. */
export const FOLLOWUP_MAX_CHARS = 400
export const FOLLOWUP_TITLE_MAX = 80
export const FOLLOWUP_LABEL_MAX = 120
export const FOLLOWUP_DETAIL_MAX = 120
/** Ceiling of the passage a selection instruction quotes. */
export const SELECTION_MAX_CHARS = 600
/** Ceiling of the label an "ask about this" button puts in its accessible name. */
export const ASK_NAME_MAX = 60

/** What one interactive element contributes to its follow-up. */
export type FollowupElement = { label: string; detail?: string; value?: string }
/** Element-level entry point; the surface decides what to do with the text. */
export type AskHandler = (element: FollowupElement) => void

export type SelectionAction = 'explain' | 'draw' | 'example'
export const SELECTION_ACTIONS: readonly SelectionAction[] = ['explain', 'draw', 'example']

/**
 * Copy keys of the plugin locale. The selection surface receives the framework
 * `t` seat bound to the `deep-view` namespace, which resolves these keys in the
 * active language; an English literal is no dictionary key, so it would fall
 * back to itself and reach the composer untranslated.
 */
const SELECTION_COPY_KEYS: Record<SelectionAction, string> = {
  explain: 'followupExplain',
  draw: 'followupDraw',
  example: 'followupExample',
}

/** Bounded text: an over-long value keeps its first characters and ends in an ellipsis. */
function bounded(text: string, max: number, collapse: boolean): string {
  const source = collapse ? text.replace(/\s+/gu, ' ').trim() : text.trim()
  const chars = [...source]
  return chars.length <= max ? source : chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…'
}

/** One bounded line: whitespace runs collapse. */
export const clip = (text: string, max: number): string => bounded(text, max, true)

/** The passage a selection instruction quotes: trimmed, line breaks kept. */
export const clipPassage = (text: string, max: number = SELECTION_MAX_CHARS): string => bounded(text, max, false)

/** The accessible name of one element's "ask about this" button. */
export function askName(element: FollowupElement, t: ViewT): string {
  return t('Ask about {label}', { label: clip(element.label, ASK_NAME_MAX) })
}

/**
 * One follow-up about an element of a card: the card title, the element's
 * label and its detail / value, each clipped.
 * @param title - card title the element belongs to; empty for an untitled card.
 * @param element - label plus the optional detail and value the element shows.
 * @param t - widget translator.
 * @returns the draft text, or undefined when the element has no label to ask about.
 */
export function followupText(title: string, element: FollowupElement, t: ViewT): string | undefined {
  const label = clip(element.label, FOLLOWUP_LABEL_MAX)
  if (label === '') return undefined
  const detail = clip([element.detail ?? '', element.value ?? ''].filter(part => part.trim() !== '').join(' · '), FOLLOWUP_DETAIL_MAX)
  const heading = clip(title, FOLLOWUP_TITLE_MAX)
  if (heading !== '' && detail !== '') return t('About {label} in {title} ({detail}):', { label, title: heading, detail })
  if (heading !== '') return t('About {label} in {title}:', { label, title: heading })
  if (detail !== '') return t('About {label} ({detail}):', { label, detail })
  return t('About {label}:', { label })
}

/**
 * One instruction about text selected in a reply.
 * @param action - which of the three follow-ups the user picked.
 * @param text - selected passage as the host read it.
 * @param t - translator of the plugin locale (the surface's `t` seat).
 * @returns the draft text, or undefined when the selection is blank.
 */
export function selectionFollowup(action: SelectionAction, text: string, t: ViewT): string | undefined {
  const passage = clipPassage(text)
  return passage === '' ? undefined : t(SELECTION_COPY_KEYS[action], { text: passage })
}
