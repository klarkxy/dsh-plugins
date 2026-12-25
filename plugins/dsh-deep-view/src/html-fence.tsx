// Inline `deepui-html` fence renderer for the 'conversation.chat.markdown.fence'
// hoc layer. The body is author HTML, not a Deep View declaration: the card
// grows in place while the fence streams and runs the body's scripts once,
// after the fence closes.
import type { ReactNode } from 'react'
import { InlineHtmlCard } from './canvas/InlineHtmlCard.tsx'
import { parseFenceHeightHint } from './canvas/stream-bootstrap.ts'
import type { DeepViewFenceProps } from './fence.tsx'

export type DeepViewHtmlFenceProps = DeepViewFenceProps & {
  /**
   * Optional raw Markdown fence info string after the language word, forwarded
   * by the host `conversation.chat.markdown.fence` slot (`MarkdownDelegateFenceInfo.meta`).
   */
  meta?: string
}

/**
 * Render one `deepui-html` fence. A body still being written keeps a quiet
 * placeholder so the frame only appears once there is something to show; a
 * closed empty fence has nothing to show and renders nothing.
 */
export function DeepViewHtmlFence(props: DeepViewHtmlFenceProps): ReactNode {
  if (props.code.trim() === '') {
    if (!props.streaming) return null
    return <div className="dvui-fence dvui-fence-pending" role="status" aria-label={props.t('preparing')}>
      <span className="dvui-fence-hint">{props.t('preparing')}</span>
    </div>
  }
  const initialHeight = parseFenceHeightHint(props.meta) ?? parseFenceHeightHint(props.language)
  return <InlineHtmlCard
    html={props.code}
    streaming={props.streaming}
    t={props.t}
    {...(initialHeight !== undefined ? { initialHeight } : {})}
    {...(props.inputActions !== undefined ? { inputActions: props.inputActions } : {})}
    {...(props.useInput !== undefined ? { useInput: props.useInput } : {})}
  />
}
