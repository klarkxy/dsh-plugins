/**
 * The plugin's own Plugins page (Settings tab): one flat list of stored slots
 * plus the grants the currently open session holds. Every write (save, replace,
 * delete, revoke) is an explicit user action behind its own button; values are
 * masked, never read back and never listed.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Input as OfficialInput, Modal, TextShimmer, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import { useFieldIds } from '@klarkxy/dsh-plugin-kit/ui-helpers'
import {
  isSlot,
  secretRefOf,
  valueProblem,
  RPC,
  type RpcResult,
} from './contracts.ts'
import { readListOutcome, type readSecretEntry } from './client-wire.ts'
import { createSecretClientState } from './client-state.ts'
import type { UiTranslate } from './ui-copy.ts'

export type SecretRpcCall = (endpoint: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>

type Entry = NonNullable<ReturnType<typeof readSecretEntry>>

type ListLoad =
  | { status: 'loading' }
  | { status: 'ready'; entries: Entry[]; skipped: number }
  | { status: 'error' }

type Confirm =
  | { kind: 'replace'; slot: string; fromAdd?: boolean }
  | { kind: 'delete'; slot: string }
  | { kind: 'revokeAll'; slot: string }
  | { kind: 'revokeSession'; slot: string }
  | null

/** `load`/`action` are page-level messages; the others belong to one control. */
type Failure = 'load' | 'action' | 'name' | 'value' | 'replace' | null

function envelope(raw: unknown): RpcResult {
  return isEnvelope(raw) ? raw : { ok: false, error: { code: 'invalid-response', message: 'RPC 返回格式无效。' } }
}
function isEnvelope(raw: unknown): raw is RpcResult {
  return typeof raw === 'object' && raw !== null && (raw as { ok?: unknown }).ok !== undefined
}

/** How many grants a `revoke` answer actually removed; anything else reads as none. */
function revokedCount(value: unknown): number {
  const revoked = (value as { revoked?: unknown } | null)?.revoked
  return typeof revoked === 'number' && revoked > 0 ? revoked : 0
}

/** Shorten a session id for display without pretending it is readable. */
export function sessionLabel(sessionId: string): string {
  return sessionId.length > 12 ? `${sessionId.slice(0, 8)}…` : sessionId
}

function GrantTag(props: { env?: boolean; http?: boolean; t: UiTranslate }): ReactNode {
  const { env, http, t } = props
  const parts: string[] = []
  if (env) parts.push(t('envGrantedHere'))
  if (http) parts.push(t('httpGrantedHere'))
  if (parts.length === 0) return null
  return <span className="dsh-ui-hint">{parts.join(' · ')}</span>
}

function SecretRow(props: {
  entry: Entry
  busy: string | null
  sessionId: string
  onReplace(slot: string): void
  onDelete(slot: string): void
  onRevokeSession(slot: string): void
  onRevokeAll(slot: string): void
  t: UiTranslate
}): ReactNode {
  const { entry, busy, sessionId, t } = props
  const grantedHere = entry.envGranted || entry.httpGranted
  return (
    <li className="sm-secret-row" data-testid={`sm-secret-${entry.slot}`}>
      <div>
        <div className="dsh-ui-list-name">{entry.slot}</div>
        <div className="sm-secret-meta">
          <span className="dsh-ui-meta sm-mono">{entry.ref}</span>
          <span className="dsh-ui-meta">{t('envName', { envKey: entry.envKey })}</span>
        </div>
        <div className="sm-secret-meta">
          <span className="dsh-ui-meta">
            {entry.envGrantedSessions + entry.httpGrantedSessions === 0
              ? t('noGrants')
              : `${t('grantedEnv', { n: entry.envGrantedSessions })} · ${t('grantedHttp', { n: entry.httpGrantedSessions })}`}
          </span>
          {sessionId && grantedHere ? <GrantTag env={entry.envGranted} http={entry.httpGranted} t={t} /> : null}
        </div>
      </div>
      <div className="sm-secret-actions">
        {sessionId && grantedHere ? (
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => props.onRevokeSession(entry.slot)}>
            {t('revokeThis')}
          </Button>
        ) : null}
        {entry.envGrantedSessions + entry.httpGrantedSessions > 0 ? (
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => props.onRevokeAll(entry.slot)}>
            {t('revokeAll')}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => props.onReplace(entry.slot)}>
          {t('replace')}
        </Button>
        <Button variant="outline" size="sm" className="sm-button-danger" disabled={busy !== null} onClick={() => props.onDelete(entry.slot)}>
          {t('delete')}
        </Button>
      </div>
    </li>
  )
}

function ConfirmDialog(props: {
  confirm: Confirm
  t: UiTranslate
  busy: boolean
  failed: boolean
  onConfirm(confirm: NonNullable<Confirm>): void
  onClose(): void
}): ReactNode {
  const { confirm, t, busy, failed } = props
  if (!confirm) return null
  const title = confirm.kind === 'replace' ? t('replaceTitle', { slot: confirm.slot })
    : confirm.kind === 'delete' ? t('deleteTitle', { slot: confirm.slot })
    : confirm.kind === 'revokeAll' ? t('revokeAllTitle', { slot: confirm.slot })
    : t('revokeThisTitle', { slot: confirm.slot })
  const body = confirm.kind === 'replace' ? t('replaceBody')
    : confirm.kind === 'delete' ? t('deleteBody')
    : confirm.kind === 'revokeAll' ? t('revokeAllBody')
    : t('sessionHint')
  const danger = confirm.kind !== 'replace'
  return (
    <Modal
      open
      onClose={props.onClose}
      title={title}
      closeLabel={t('close')}
      className="sm-root"
      footer={<div className="dsh-ui-actions dsh-ui-actions-end">
        <Button variant="outline" onClick={props.onClose} disabled={busy}>{t('cancel')}</Button>
        <Button variant={danger ? 'outline' : 'primary'} className={danger ? 'sm-button-danger' : undefined}
          disabled={busy} onClick={() => props.onConfirm(confirm)}>
          {t('confirm')}
        </Button>
      </div>}>
      <p className="dsh-ui-help">{body}</p>
      {failed ? <p className="dsh-ui-error" role="alert">{t('actionFailed')}</p> : null}
    </Modal>
  )
}

export function SecretManagerSettings(props: {
  call: SecretRpcCall
  sessionId: string
  t: UiTranslate
}): ReactNode {
  const { call, sessionId, t } = props
  const gateRef = useRef<ReturnType<typeof createSecretClientState> | null>(null)
  if (!gateRef.current) gateRef.current = createSecretClientState()
  const gate = gateRef.current
  // An action that resolves after unmount must not start another list read:
  // a fresh gate ticket would outlive the page that owns it.
  const aliveRef = useRef(false)

  const [list, setList] = useState<ListLoad>({ status: 'loading' })
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [replaceValue, setReplaceValue] = useState('')
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [busy, setBusy] = useState<'add' | 'confirm' | null>(null)
  const valueRef = useRef<HTMLInputElement | null>(null)
  const replaceRef = useRef<HTMLInputElement | null>(null)
  const [failure, setFailure] = useState<Failure>(null)
  const [notice, setNotice] = useState<{ seq: number; text: string } | null>(null)
  const noticeSeq = useRef(0)

  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false; gate.cancel() }
  }, [gate])

  // The Toast only restarts its cycle on a remount, so the same text twice in
  // a row needs a new key.
  const showNotice = useCallback((text: string): void => {
    noticeSeq.current += 1
    setNotice({ seq: noticeSeq.current, text })
  }, [])

  const load = useCallback(async (): Promise<void> => {
    if (!aliveRef.current) return
    const { ticket, signal } = gate.begin()
    setList(current => current.status === 'ready' ? current : { status: 'loading' })
    // A field error belongs to what the user typed, so a session switch must
    // not wipe it; only the page-level messages go with the old list.
    setFailure(current => (current === 'load' || current === 'action' ? null : current))
    try {
      const raw = await call(RPC.list, sessionId ? { sessionId } : {}, signal)
      if (!gate.isCurrent(ticket)) return
      const result = envelope(raw)
      if (!result.ok) { setList({ status: 'error' }); return }
      const outcome = readListOutcome(result.value)
      if (!outcome) { setList({ status: 'error' }); return }
      setList({ status: 'ready', entries: outcome.entries, skipped: outcome.skipped })
    } catch {
      if (!gate.isCurrent(ticket)) return
      setList({ status: 'error' })
    }
  }, [gate, call, sessionId])

  useEffect(() => { void load() }, [load])

  // Opening a dialog is a new intent, so the last action/replace failure and
  // any previous slot's replace draft do not follow the user into it.
  const openConfirm = useCallback((next: NonNullable<Confirm>, initialReplaceValue = ''): void => {
    if (replaceRef.current) replaceRef.current.value = initialReplaceValue
    setReplaceValue(initialReplaceValue)
    setFailure(current => (current === 'action' || current === 'replace' ? null : current))
    setConfirm(next)
  }, [])

  const closeConfirm = useCallback((): void => {
    if (replaceRef.current) replaceRef.current.value = ''
    setReplaceValue('')
    setFailure(current => (current === 'action' || current === 'replace' ? null : current))
    setConfirm(null)
  }, [])

  const add = useCallback(async (): Promise<void> => {
    const slot = name.trim()
    const entered = value
    if (!isSlot(slot)) { setFailure('name'); return }
    const problem = valueProblem(entered)
    if (problem) { setFailure('value'); return }
    if (busy) return
    // A slot that already exists is a replacement: it overwrites the value and
    // revokes every session grant for it, so it asks through the list's own
    // replace dialog. The add form keeps what was typed until that request
    // leaves, so cancelling the dialog costs nothing.
    if (list.status === 'ready' && list.entries.some(entry => entry.slot === slot)) {
      setFailure(null)
      openConfirm({ kind: 'replace', slot, fromAdd: true }, entered)
      return
    }
    setBusy('add')
    setFailure(null)
    try {
      // Clear the field — DOM node included — before the request leaves.
      if (valueRef.current) valueRef.current.value = ''
      setValue('')
      const raw = await call(RPC.save, { slot, value: entered, createOnly: true })
      const result = envelope(raw)
      if (!result.ok) {
        if (result.error.code === 'exists') {
          // Another client created the slot or the list was stale/unloaded:
          // restore the add draft and ask for explicit replace confirmation.
          if (valueRef.current) valueRef.current.value = entered
          setValue(entered)
          openConfirm({ kind: 'replace', slot, fromAdd: true }, entered)
          void load()
          return
        }
        // The Host rejected the value itself, so nothing was stored: the user
        // gets the field back to fix instead of a generic failure. Every other
        // failure keeps the generic message and leaves the field empty.
        if (result.error.code === 'invalid') {
          if (valueRef.current) valueRef.current.value = entered
          setValue(entered)
          setFailure('value')
        } else {
          setFailure('action')
        }
        return
      }
      showNotice(t('savedDone'))
      setName('')
      await load()
    } catch {
      if (valueRef.current) valueRef.current.value = ''
      setValue('')
      setFailure('action')
    } finally {
      setBusy(null)
    }
  }, [name, value, busy, list, call, load, openConfirm, showNotice, t])

  const runConfirm = useCallback(async (target: NonNullable<Confirm>): Promise<void> => {
    if (busy) return
    setBusy('confirm')
    setFailure(null)
    try {
      let raw: unknown
      const entered = replaceValue
      const fromAdd = target.kind === 'replace' && target.fromAdd === true
      if (target.kind === 'replace') {
        const problem = valueProblem(entered)
        if (problem) { setFailure('replace'); return }
        // The typed value leaves the field the moment the request goes out —
        // DOM node included — it never stays behind to be echoed or replayed.
        if (replaceRef.current) replaceRef.current.value = ''
        setReplaceValue('')
        // A replace routed from the add form still holds the same value there.
        if (fromAdd) {
          if (valueRef.current) valueRef.current.value = ''
          setValue('')
        }
        raw = await call(RPC.save, { slot: target.slot, value: entered })
      } else if (target.kind === 'delete') {
        raw = await call(RPC.delete, { slot: target.slot })
      } else if (target.kind === 'revokeAll') {
        raw = await call(RPC.revoke, { slot: target.slot })
      } else {
        raw = await call(RPC.revoke, { slot: target.slot, sessionId })
      }
      const result = envelope(raw)
      if (!result.ok) {
        if (target.kind === 'replace' && result.error.code === 'invalid') {
          // Nothing was stored, so the rejected value goes back into the field.
          if (replaceRef.current) replaceRef.current.value = entered
          setReplaceValue(entered)
          setFailure('replace')
        } else {
          setFailure('action')
        }
        return
      }
      setConfirm(null)
      if (target.kind === 'replace') {
        // A replace routed from the add form finishes that add, so the form
        // resets like a plain save.
        if (fromAdd) setName(current => (current.trim() === target.slot ? '' : current))
        showNotice(t('savedDone'))
      } else if (target.kind === 'delete') {
        showNotice(t('deletedDone'))
      } else {
        // `revoked: 0` means the grant was already gone; that is not a success.
        showNotice(revokedCount(result.value) > 0 ? t('revokeDone') : t('revokeNone'))
      }
      await load()
    } catch {
      setFailure('action')
    } finally {
      setBusy(null)
    }
  }, [busy, replaceValue, call, sessionId, load, showNotice, t])

  const entries = list.status === 'ready' ? list.entries : []
  const hasSession = sessionId.length > 0
  const anyGrantedHere = entries.some(entry => entry.envGranted || entry.httpGranted)
  const hasNameHint = isSlot(name.trim())
  const nameField = useFieldIds({ hasHint: hasNameHint, hasError: failure === 'name', labelledBy: true })
  const valueField = useFieldIds({ hasHint: true, hasError: failure === 'value', labelledBy: true })
  const replaceField = useFieldIds({ hasError: failure === 'replace', labelledBy: true })

  return (
    <div className="sm-root dsh-ui-panel" data-testid="sm-settings">
      <div className="dsh-ui-stack">
        <h4 className="dsh-ui-heading">{t('secretsTitle')}</h4>
        <p className="dsh-ui-help">{t('addHint')}</p>
        <div className="sm-add-grid">
          <div className="dsh-ui-field">
            <span className="dsh-ui-label" id={nameField.labelId}>{t('nameLabel')}</span>
            <OfficialInput
              type="text"
              className="sm-input"
              value={name}
              placeholder={t('namePlaceholder')}
              disabled={busy !== null}
              {...nameField.controlProps}
              onChange={event => { setName(event.target.value); setFailure(current => current === 'name' ? null : current) }}
            />
            {hasNameHint ? <span id={nameField.hintId} className="dsh-ui-hint sm-mono">{secretRefOf(name.trim())}</span> : null}
          </div>
          <div className="dsh-ui-field">
            <span className="dsh-ui-label" id={valueField.labelId}>{t('valueLabel')}</span>
            <OfficialInput
              ref={valueRef}
              type="password"
              className="sm-input"
              value={value}
              placeholder={t('placeholder')}
              disabled={busy !== null}
              autoComplete="off"
              {...valueField.controlProps}
              onChange={event => { setValue(event.target.value); setFailure(current => current === 'value' ? null : current) }}
            />
            <span id={valueField.hintId} className="dsh-ui-hint">{t('valueHint')}</span>
          </div>
        </div>
        {failure === 'name' ? <p id={nameField.errorId} className="dsh-ui-error" role="alert">{t('nameInvalid')}</p> : null}
        {failure === 'value' ? <p id={valueField.errorId} className="dsh-ui-error" role="alert">{t('valueInvalid')}</p> : null}
        <div className="dsh-ui-actions">
          <Button variant="primary" disabled={busy !== null || name.trim().length === 0 || value.length === 0}
            onClick={() => void add()}>
            {busy === 'add' ? <TextShimmer active>{t('submitBusy')}</TextShimmer> : t('save')}
          </Button>
          <Button variant="outline" disabled={busy !== null} onClick={() => void load()}>{t('refresh')}</Button>
        </div>
        {failure === 'action' && confirm === null ? <p className="dsh-ui-error" role="alert">{t('actionFailed')}</p> : null}
        {list.status === 'loading' ? (
          <p className="dsh-ui-loading" role="status"><TextShimmer active>{t('listLoading')}</TextShimmer></p>
        ) : null}
        {list.status === 'error' ? (
          <div className="dsh-ui-stack">
            <p className="dsh-ui-error" role="alert">{t('listFailed')}</p>
            <div className="dsh-ui-actions"><Button variant="outline" onClick={() => void load()}>{t('retry')}</Button></div>
          </div>
        ) : null}
        {list.status === 'ready' && entries.length === 0 && list.skipped === 0 ? (
          <p className="dsh-ui-empty">{t('listEmpty')}</p>
        ) : null}
        {/* The notice sits above the rows so the last row stays the entry's last element. */}
        {list.status === 'ready' && list.skipped > 0 ? <p className="dsh-ui-hint">{t('listPartial')}</p> : null}
        {entries.length > 0 ? (
          <ul className="dsh-ui-list">
            {entries.map(entry => (
              <SecretRow
                key={entry.slot}
                entry={entry}
                busy={busy}
                sessionId={sessionId}
                t={t}
                onReplace={slot => openConfirm({ kind: 'replace', slot })}
                onDelete={slot => openConfirm({ kind: 'delete', slot })}
                onRevokeSession={slot => openConfirm({ kind: 'revokeSession', slot })}
                onRevokeAll={slot => openConfirm({ kind: 'revokeAll', slot })}
              />
            ))}
          </ul>
        ) : null}
      </div>

      <div className="dsh-ui-stack">
        <h4 className="dsh-ui-heading">{t('grantsTitle')}</h4>
        {!hasSession ? <p className="dsh-ui-empty">{t('noSession')}</p> : (
          <div className="dsh-ui-stack">
            <p className="dsh-ui-meta">{t('grantsFor', { session: sessionLabel(sessionId) })}</p>
            {anyGrantedHere ? (
              <p className="dsh-ui-hint">{t('sessionHint')}</p>
            ) : list.status === 'ready' && list.skipped > 0 ? (
              <p className="dsh-ui-hint">{t('listPartial')}</p>
            ) : (
              <p className="dsh-ui-empty">{t('grantsEmpty')}</p>
            )}
          </div>
        )}
      </div>

      {confirm?.kind === 'replace' ? (
        <Modal
          open
          onClose={closeConfirm}
          title={t('replaceTitle', { slot: confirm.slot })}
          closeLabel={t('close')}
          className="sm-root"
          footer={<div className="dsh-ui-actions dsh-ui-actions-end">
            <Button variant="outline" disabled={busy !== null} onClick={closeConfirm}>{t('cancel')}</Button>
            <Button variant="primary" disabled={busy !== null || replaceValue.length === 0}
              onClick={() => void runConfirm(confirm)}>
              {busy === 'confirm' ? <TextShimmer active>{t('submitBusy')}</TextShimmer> : t('confirm')}
            </Button>
          </div>}>
          <div className="dsh-ui-stack">
            <p className="dsh-ui-help">{t('replaceBody')}</p>
            <div className="dsh-ui-field">
              <span className="dsh-ui-label" id={replaceField.labelId}>{t('replaceFieldLabel')}</span>
              <OfficialInput
                ref={replaceRef}
                type="password"
                className="sm-input"
                value={replaceValue}
                placeholder={t('placeholder')}
                disabled={busy !== null}
                autoFocus
                autoComplete="off"
                {...replaceField.controlProps}
                onChange={event => { setReplaceValue(event.target.value); setFailure(current => current === 'replace' ? null : current) }}
              />
              {failure === 'replace' ? <p id={replaceField.errorId} className="dsh-ui-error" role="alert">{t('valueInvalid')}</p> : null}
            </div>
            {failure === 'action' ? <p className="dsh-ui-error" role="alert">{t('actionFailed')}</p> : null}
          </div>
        </Modal>
      ) : null}
      {confirm && confirm.kind !== 'replace' ? (
        <ConfirmDialog
          confirm={confirm}
          t={t}
          busy={busy !== null}
          failed={failure === 'action'}
          onConfirm={target => void runConfirm(target)}
          onClose={closeConfirm}
        />
      ) : null}
      {notice ? <Toast key={notice.seq} text={notice.text} tone="success" onDone={() => setNotice(null)} /> : null}
    </div>
  )
}
