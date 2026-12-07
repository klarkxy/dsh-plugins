import type { ViewNode } from './contracts.ts'
import type { AskHandler } from './followup.ts'
import type { ViewT } from './ui.tsx'

/** Shared face of the native rich nodes. All interaction remains host-owned:
 * models supply JSON only; components publish bindings into the view scope. */
export type RichNodeProps = {
  node: ViewNode
  lookup(name: string): unknown
  setInput(id: string, value: unknown): void
  t: ViewT
  /** Element-level follow-up entry; absent leaves the view without "ask about this". */
  ask?: AskHandler
}
