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
  return `${prefix}-${candidate || 'x'}-${digest}`.slice(0, 80)
}

export function patCredentialKey(siteId: string): CredentialKey {
  return credentialKey(CREDENTIAL_SCOPE, normalizeSecretSegment(siteId, 'pat'))
}

export function groupCredentialKey(siteId: string, group: string): CredentialKey {
  return credentialKey(CREDENTIAL_SCOPE, normalizeSecretSegment(`${siteId}\0${group}`, 'grp'))
}

function decodeSecret(record: CredentialRecord | undefined, expectedKind: string): string | undefined {
  if (!record || record.kind !== 'grant') return undefined
  const payload = (record as { payload?: unknown }).payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const row = payload as Record<string, unknown>
  if (row.v !== PAYLOAD_VERSION || row.kind !== expectedKind || typeof row.secret !== 'string' || row.secret.length === 0) return undefined
  return row.secret
}

function encodeSecret(kind: string, secret: string, extra: Record<string, string> = {}): CredentialRecord {
  return { kind: 'grant', payload: { v: PAYLOAD_VERSION, kind, secret, ...extra } } as CredentialRecord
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

  async readGroupToken(siteId: string, group: string): Promise<string | undefined> {
    return decodeSecret(await this.options.credentials.readRecord(groupCredentialKey(siteId, group)), 'group-token')
  }

  async writeGroupToken(siteId: string, group: string, secret: string): Promise<void> {
    await this.options.credentials.modifyRecord(groupCredentialKey(siteId, group), async () => encodeSecret('group-token', secret, { siteId, group }))
  }

  async deleteGroupToken(siteId: string, group: string): Promise<void> {
    await this.options.credentials.deleteRecord(groupCredentialKey(siteId, group))
  }

  async deleteSite(siteId: string): Promise<void> {
    await this.deletePat(siteId)
    const records = await this.options.credentials.listRecords()
    await Promise.all(records.map(async entry => {
      const key = String(entry.key)
      if (!key.startsWith(`${CREDENTIAL_SCOPE}/grp-`)) return
      const record = await this.options.credentials.readRecord(entry.key)
      const payload = (record as { payload?: unknown } | undefined)?.payload
      if (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as Record<string, unknown>).siteId === siteId) {
        await this.options.credentials.deleteRecord(entry.key)
      }
    }))
  }
}
