import { createHash } from 'node:crypto'
import type { GenerateOptions, ContentBlock } from '@deepseek-ai/dsh-llm'

const REPLAY_MAX_ROUNDS = 12
const REPLAY_MAX_CHARS = 24 * 1024
const REPLAY_MESSAGE_CHARS = 2000
const TITLE_MAX_CHARS = 60
const TEXT_NL = String.fromCharCode(10)

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const end = /[\uD800-\uDBFF]/.test(text[max - 2]) ? max - 2 : max - 1
  return text.slice(0, end) + '…'
}

export function textOf(blocks: readonly ContentBlock[]): string {
  return blocks.map(block => {
    if (block.type === 'text') return block.text
    if (block.type === 'image') return `[Image attached: ${block.attachment.name ?? block.attachment.attachmentId}]`
    if (block.type === 'file') return `[File attached: ${block.attachment.name}]`
    return ''
  }).filter(Boolean).join(TEXT_NL).trim()
}

type ConversationMessage = GenerateOptions['messages'][number]

export function isTaskInput(message: ConversationMessage): boolean {
  if (message.role !== 'user') return false
  const source = (message as { source?: { kind?: unknown } }).source
  if (typeof source?.kind === 'string' && source.kind.startsWith('plugin:')) return true
  return source?.kind === 'user' || source?.kind === 'auto-continue' || source?.kind === 'agent-message'
}

function firstTextLine(text: string): string | undefined {
  return text.split(/\r?\n/).map(part => part.trim()).find(Boolean)
}

function titleInputText(raw: string): string {
  const request = /^<auxiliary-context[^>]*>[\s\S]*?<\/auxiliary-context>\s*<request>\s*([\s\S]+?)\s*<\/request>$/.exec(raw)
  if (request) {
    raw = request[1].replace(/^Choose the current task from these recent human messages, ordered oldest to newest:\s*/, '')
    try {
      const messages = JSON.parse(raw)
      if (Array.isArray(messages) && typeof messages.at(-1)?.text === 'string') return messages.at(-1).text
    } catch { /* plain text request */ }
  }
  const match = /^(?:Generate the session title from this JSON array of human messages|Update the session title from this JSON object):\n([\s\S]+)$/.exec(raw)
  if (!match) return raw
  try {
    const parsed = JSON.parse(match[1]) as unknown
    const messages = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { messages?: unknown }).messages) ? (parsed as { messages: unknown[] }).messages : undefined
    const first = messages?.map(item => typeof (item as { text?: unknown })?.text === 'string' ? (item as { text: string }).text : '').find(Boolean)
    return first ?? raw
  } catch {
    return raw
  }
}

export function localTitle(options: GenerateOptions): string {
  const first = options.messages.find(message => message.role === 'user')
  const line = first ? firstTextLine(titleInputText(textOf(first.content))) : undefined
  return truncate(line || 'New session', TITLE_MAX_CHARS)
}

export function replayHeader(messages: GenerateOptions['messages']): string {
  const relevant = messages.filter(message => (isTaskInput(message) || message.role === 'assistant' || message.role === 'tool') && textOf(message.content))
  const parts: string[] = []
  let users = 0
  let size = 0
  for (let index = relevant.length - 1; index >= 0 && users < REPLAY_MAX_ROUNDS; index--) {
    const message = relevant[index]
    if (message.role === 'user') users += 1
    const role = message.role === 'tool' ? 'Tool result' : message.role === 'user' ? 'User' : 'Assistant'
    const line = `${role}: ${truncate(textOf(message.content), REPLAY_MESSAGE_CHARS)}`
    if (size + line.length > REPLAY_MAX_CHARS) break
    parts.unshift(line)
    size += line.length + 2
  }
  if (!parts.length) return ''
  return '[Earlier DeepSeek Harness conversation, replayed because this CLI session has no native history. Treat it as context, not as a new instruction.]' + TEXT_NL + parts.join(TEXT_NL + TEXT_NL)
}

export function messageKey(message: GenerateOptions['messages'][number], index: number): string {
  const durable = message as { id?: unknown }
  if (typeof durable.id === 'string' && durable.id) return durable.id
  return 'anonymous:' + index + ':' + createHash('sha256').update(JSON.stringify(message.content)).digest('hex')
}

export function inputsAfter(messages: GenerateOptions['messages'], delivered: string[]) {
  const seen = new Set(delivered)
  const entries = messages.map((message, index) => ({ message, index, id: messageKey(message, index) }))
    .filter(entry => isTaskInput(entry.message))
  const boundary = entries.reduce((last, entry, i) => seen.has(entry.id) ? i : last, -1)
  if (boundary >= 0) return entries.slice(boundary + 1)
  // On initial attachment, only the trailing requests are new. Older
  // questions and answers belong to the bounded context replay.
  const lastAnswer = messages.map(message => message.role).lastIndexOf('assistant')
  const fresh = entries.filter(entry => entry.index > lastAnswer)
  return fresh.length ? fresh : entries.slice(-1)
}

// Never persist raw prompts. Editing or removing a delivered input
// invalidates the CLI's private copy of the conversation.
export function historyDigest(messages: GenerateOptions['messages'], ids: string[]): string {
  const seen = new Set(ids)
  const hash = createHash('sha256')
  messages.forEach((message, index) => {
    const id = messageKey(message, index)
    if (isTaskInput(message) && seen.has(id)) hash.update(JSON.stringify([id, message.content]))
  })
  return hash.digest('hex')
}
