// Inline `deepui-html` fence renderer for the 'conversation.chat.markdown.fence'
// hoc layer. The body is author HTML, not a Deep View declaration: the card
// grows in place while the fence streams and runs the body's scripts once,
// after the fence closes.
import type { ReactNode } from 'react'
import { InlineHtmlCard } from './canvas/InlineHtmlCard.tsx'
import type { DeepViewFenceProps } from './fence.tsx'

/**
 * Render one `deepui-html` fence. A body still being written keeps a quiet
 * placeholder so the frame only appears once there is something to show; a
 * closed empty fence has nothing to show and renders nothing.
 */
export function DeepViewHtmlFence(props: DeepViewFenceProps): ReactNode {
  if (props.code.trim() === '') {
    if (!props.streaming) return null
    return <div className="dvui-fence dvui-fence-pending" role="status" aria-label={props.t('preparing')}>
      <span className="dvui-fence-hint">{props.t('preparing')}</span>
    </div>
  }
  return <InlineHtmlCard
    html={props.code}
    streaming={props.streaming}
    t={props.t}
    {...(props.sessionId !== undefined ? { sessionId: props.sessionId } : {})}
    {...(props.call !== undefined ? { call: props.call } : {})}
    {...(props.inputActions !== undefined ? { inputActions: props.inputActions } : {})}
    {...(props.useInput !== undefined ? { useInput: props.useInput } : {})}
  />
}
