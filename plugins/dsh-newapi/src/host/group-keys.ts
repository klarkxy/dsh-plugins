import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { NewapiSite } from '../protocol.js'

/** Group-key persistence in the credential-reference plane consumed by pi-ai. */
export class ReferenceGroupKeyStore {
  constructor(private readonly credentials: CredentialProvider, private readonly lookupSite: (siteId: string) => NewapiSite | undefined) {}

  private refName(siteId: string, group: string): string | undefined {
    return this.lookupSite(siteId)?.groupProviders[group]?.credentialRef
  }

  async readGroupToken(siteId: string, group: string): Promise<string | undefined> {
    const name = this.refName(siteId, group)
    if (!name) return undefined
    return (await this.credentials.resolve(credentialRef(name)).catch(() => undefined))?.value
  }

  async writeGroupToken(siteId: string, group: string, secret: string): Promise<void> {
    const name = this.refName(siteId, group)
    if (!name) throw new Error(`missing credential ref for ${siteId}/${group}`)
    await this.credentials.set(credentialRef(name), secret)
  }

  async deleteGroupToken(siteId: string, group: string): Promise<void> {
    const name = this.refName(siteId, group)
    if (name) await this.credentials.unset(credentialRef(name))
  }

  async deleteCredentialRef(name: string): Promise<void> {
    if (name) await this.credentials.unset(credentialRef(name))
  }

  async deleteSite(siteId: string): Promise<void> {
    const site = this.lookupSite(siteId)
    for (const row of Object.values(site?.groupProviders ?? {})) {
      await this.credentials.unset(credentialRef(row.credentialRef)).catch(() => {})
    }
  }
}
