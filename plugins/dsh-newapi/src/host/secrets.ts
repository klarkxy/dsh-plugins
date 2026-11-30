import { createHash } from 'node:crypto'
import { credentialKey, type CredentialKey, type CredentialProvider, type CredentialRecord } from '@deepseek-ai/dsh-credentials'

export const CREDENTIAL_SCOPE = 'newapi'
const PAYLOAD_VERSION = 1

export interface SecretStoreOptions {
  credentials: CredentialProvider
}

export function normalizeSecretSegment(raw: string, prefix: string): string {
  const base = raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-')
  const digest = createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 10)
  const candidate = (base || 'item').replace(/^[^a-z]+/, '')
  const head = `${prefix}-${candidate || 'x'}`.slice(0, 80 - 11)
  return `${head}-${digest}`
}

export function patCredentialKey(siteId: string): CredentialKey {
  return credentialKey(CREDENTIAL_SCOPE, normalizeSecretSegment(siteId, 'pat'))
}

function decodeSecret(record: CredentialRecord | undefined, expectedKind: string): string | undefined {
  if (!record || record.kind !== 'grant') return undefined
  const payload = (record as { payload?: unknown }).payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const row = payload as Record<string, unknown>
  if (row.v !== PAYLOAD_VERSION || row.kind !== expectedKind || typeof row.secret !== 'string' || row.secret.length === 0) return undefined
  return row.secret
}

function encodeSecret(kind: string, secret: string): CredentialRecord {
  return { kind: 'grant', payload: { v: PAYLOAD_VERSION, kind, secret } } as CredentialRecord
}

/** Secret persistence backed exclusively by the host credential record seam. */
export class NewApiSecretStore {
  constructor(private readonly options: SecretStoreOptions) {}

  async readPat(siteId: string): Promise<string | undefined> {
    return decodeSecret(await this.options.credentials.readRecord(patCredentialKey(siteId)), 'pat')
  }

  async writePat(siteId: string, secret: string): Promise<void> {
    await this.options.credentials.modifyRecord(patCredentialKey(siteId), async () => encodeSecret('pat', secret))
  }

  async deletePat(siteId: string): Promise<void> {
    await this.options.credentials.deleteRecord(patCredentialKey(siteId))
  }

  async deleteSite(siteId: string): Promise<void> {
    await this.deletePat(siteId)
  }
}
