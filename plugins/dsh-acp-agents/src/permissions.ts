import type { RequestPermissionRequest, RequestPermissionResponse, SessionModeState } from '@agentclientprotocol/sdk'
import { rejectPermission } from './engine.ts'

export type SandboxModeName = 'read-only' | 'workspace-write' | 'danger-full-access'

const MODE_WORDS: Record<SandboxModeName, RegExp[]> = {
  'read-only': [/read.?only/i, /\bplan\b/i, /\bask\b/i, /safe/i, /inspect/i],
  'workspace-write': [/default/i, /accept.?edits?/i, /workspace/i, /\bedit\b/i, /\bcode\b/i, /normal/i],
  'danger-full-access': [/bypass/i, /yolo/i, /danger/i, /full.?access/i, /unrestricted/i, /auto(?:nomous)?/i],
}

export function selectMode(modes: SessionModeState | null | undefined, sandbox: SandboxModeName): string | undefined {
  const available = modes?.availableModes ?? []
  if (!available.length) return undefined
  for (const pattern of MODE_WORDS[sandbox]) {
    const found = available.find(mode => pattern.test(mode.id) || pattern.test(mode.name) || (mode.description ? pattern.test(mode.description) : false))
    if (found) return found.id
  }
  if (sandbox === 'workspace-write') return modes?.currentModeId
  return undefined
}


export function modeSelectionSandbox(spec: { sandbox: SandboxModeName; approval?: 'ask' | 'never' }): SandboxModeName {
  return spec.sandbox === 'danger-full-access' && spec.approval !== 'never' ? 'workspace-write' : spec.sandbox
}

export function readOnlyMustRefuse(kind: string | undefined): boolean {
  return kind === 'edit' || kind === 'delete' || kind === 'move' || kind === 'execute'
}

export function permissionReason(params: RequestPermissionRequest): string {
  const paths = (params.toolCall.locations ?? []).map(location => location.line == null ? location.path : `${location.path}:${location.line}`)
  const title = params.toolCall.title || 'ACP tool call'
  return paths.length ? `${title}\n${paths.join('\n')}` : title
}

interface ApprovalHost {
  request(input: {
    agent: unknown
    toolName: string
    reason?: string
    displayReason?: { en: string; [locale: string]: string }
    signal?: AbortSignal
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
}

export function permissionHandler(input: {
  approval: ApprovalHost
  agent: unknown
  signal?: AbortSignal
  readOnly: boolean | (() => boolean)
  displayReason?: { en: string; [locale: string]: string }
}): (params: RequestPermissionRequest) => Promise<RequestPermissionResponse> {
  return async params => {
    const kind = params.toolCall.kind ?? 'other'
    const readOnly = typeof input.readOnly === 'function' ? input.readOnly() : input.readOnly
    if (readOnly && readOnlyMustRefuse(kind)) return rejectPermission(params)
    const allowOnce = params.options.find(option => option.kind === 'allow_once')
    if (!allowOnce) return rejectPermission(params)
    let outcome: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
    try {
      const reason = permissionReason(params)
      outcome = await input.approval.request({
        agent: input.agent,
        toolName: `acp:${kind}`,
        reason,
        displayReason: input.displayReason ?? { en: reason },
        signal: input.signal,
      })
    } catch {
      return rejectPermission(params)
    }
    if (outcome === 'allowed-once') return { outcome: { outcome: 'selected', optionId: allowOnce.optionId } }
    return rejectPermission(params)
  }
}
