// Adapted from @deepseek-ai/dsh-util-workspace-path 0.4.0-rc.1 (MIT License).
// Copyright (c) 2026 DeepSeek.
// `dsh-resource://file/…` address grammar shared by the show_canvas tool (Host)
// and the canvas renderer (Web Client); keeps encoding identical to the host so
// addresses the tool emits resolve to the same resource the Sidebar reads.
const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'

/** File or directory coordinates on the local filesystem or an execution host. */
export type WorkspaceLocation = {
  readonly hostId?: string
  readonly path: string
}

/** Build a wire `WorkspaceLocation`, omitting `hostId` for the local filesystem. */
export function workspaceLocationOf(path: string, hostId?: string): WorkspaceLocation {
  return hostId !== undefined && hostId.length > 0 ? { hostId, path } : { path }
}

/** Component-encode one id or path segment, keeping `:` literal for drive letters. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

/** Encode a `/`-separated path segment by segment. */
function encodePath(path: string): string {
  return path.split('/').map(encodeSegment).join('/')
}

/** Whether a path uses a Windows drive or UNC prefix. */
function isWindowsStylePath(value: string): boolean {
  return /^[A-Za-z]:[/\\]/.test(value) || value.startsWith('\\\\')
}

/** Whether a path is absolute in either spelling the Host accepts: POSIX (`/a/b`) or Windows drive or UNC. */
export function isAbsoluteWorkspacePath(path: string): boolean {
  return path.startsWith('/') || isWindowsStylePath(path)
}

/** Normalize `.` / `..` segments and mixed separators while preserving POSIX, Windows drive, or UNC roots. */
function normalizeWorkspacePath(raw: string, preferredSep?: '/' | '\\'): string {
  let prefix = ''
  let sep: '/' | '\\' = preferredSep ?? '/'
  let rest = raw
  let absolute = false

  const unc = /^(\\\\|\/\/)([^/\\]+)[/\\]([^/\\]+)(?:[/\\](.*))?$/u.exec(raw)
  if (unc) {
    absolute = true
    sep = preferredSep ?? (unc[1] === '\\\\' ? '\\' : '/')
    prefix = `${sep}${sep}${unc[2]}${sep}${unc[3]}`
    rest = unc[4] ?? ''
  } else {
    const drive = /^([A-Za-z]:)([/\\])(.*)$/u.exec(raw)
    if (drive) {
      absolute = true
      sep = preferredSep ?? (drive[2] === '\\' ? '\\' : '/')
      prefix = `${drive[1]}${sep}`
      rest = drive[3] ?? ''
    } else if (raw.startsWith('/')) {
      absolute = true
      sep = '/'
      prefix = '/'
      rest = raw.slice(1)
    }
  }

  const stack: string[] = []
  for (const seg of rest.split(/[/\\]+/u)) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (absolute) {
        if (stack.length > 0) stack.pop()
      } else if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop()
      } else {
        stack.push('..')
      }
    } else {
      stack.push(seg)
    }
  }

  if (unc) return stack.length > 0 ? `${prefix}${sep}${stack.join(sep)}` : prefix
  if (absolute) return `${prefix}${stack.join(sep)}`
  return stack.length > 0 ? stack.join(sep) : '.'
}

/** Resolve a Workspace-relative path against `cwd`; absolute paths and unknown roots stay as given (normalizing `.`/`..` and separators). */
export function resolveWorkspacePath(cwd: string | undefined, path: string): string {
  if (isAbsoluteWorkspacePath(path)) return normalizeWorkspacePath(path)
  if (cwd === undefined || cwd === '') return path
  const separator: '/' | '\\' = isWindowsStylePath(cwd) && cwd.includes('\\') ? '\\' : '/'
  const base = cwd.replace(/[/\\]+$/u, '')
  return normalizeWorkspacePath(`${base}${separator}${path}`, separator)
}

/** Build the address of a file read through one Session; leading `./` prefixes are dropped. */
export function sessionFileAddress(sessionId: string, path: string, hostId?: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  const query = hostId !== undefined && hostId.length > 0 ? `?host=${encodeURIComponent(hostId)}` : ''
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${encodePath(normalized)}${query}`
}

/**
 * The address for a path as a caller holds it: carries the absolute path
 * whenever `cwd` is known (joining relative paths to `cwd`), matching DSH 0.4's
 * absolute-path `WorkspaceLocation` requirement while keeping unknown roots
 * readable on best effort.
 */
export function fileAddressFor(
  sessionId: string,
  cwd: string | undefined,
  path: string,
  hostId?: string,
): string {
  return sessionFileAddress(sessionId, resolveWorkspacePath(cwd, path), hostId)
}

/** The file one session address names: the Session, optional execution host, and path handed to the Host. */
export type SessionFile = {
  readonly sessionId: string
  readonly path: string
  readonly hostId?: string
}

/** Read and decode the `host` query parameter when present before any `#` fragment. */
function parseHostQuery(address: string, suffixStart: number): string | undefined {
  if (suffixStart === -1 || address[suffixStart] !== '?') return undefined
  const hash = address.indexOf('#', suffixStart + 1)
  const query = address.slice(suffixStart + 1, hash === -1 ? undefined : hash)
  for (const part of query.split('&')) {
    if (!part.startsWith('host=')) continue
    const decoded = decodeURIComponent(part.slice(5))
    return decoded.length > 0 ? decoded : undefined
  }
  return undefined
}

/**
 * Read a `dsh-resource://file/session/…` address back into its parts without
 * resolving `.` or `..`. Decodes an optional `?host=` parameter; other query
 * parameters and fragment suffixes are ignored. Other scopes (or malformed
 * escapes) return `undefined`.
 */
export function sessionFileOf(address: string): SessionFile | undefined {
  try {
    if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
    const end = address.search(/[?#]/)
    const [scope, id, ...segments] = address.slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end).split('/')
    if (scope !== 'session' || id === undefined || id === '' || segments.length === 0) return undefined
    const hostId = parseHostQuery(address, end)
    return {
      sessionId: decodeURIComponent(id),
      path: segments.map(decodeURIComponent).join('/'),
      ...(hostId === undefined ? {} : { hostId }),
    }
  } catch {
    return undefined
  }
}
