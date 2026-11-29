import {
  ensureSkPrefix,
  isMaskedOrInvalidKey,
  NewApiClient,
  NewApiError,
} from './pat-client.js'

export const MANAGED_TOKEN_PREFIX = 'dsh-auto-'

export function buildManagedTokenName(group: string): string {
  return `${MANAGED_TOKEN_PREFIX}${group}`
}

export interface GroupTokenPersistence {
  readGroupToken(siteId: string, group: string): Promise<string | undefined>
  writeGroupToken(siteId: string, group: string, secret: string): Promise<void>
  deleteGroupToken(siteId: string, group: string): Promise<void>
  deleteSite(siteId: string): Promise<void>
}

export interface TokenManagerOptions {
  secrets: GroupTokenPersistence
}

/** Lazy per-group token provisioning backed by host credential records. */
export class GroupTokenManager {
  private readonly secrets: GroupTokenPersistence
  private readonly inflight = new Map<string, Promise<string>>()

  constructor(options: TokenManagerOptions) {
    this.secrets = options.secrets
  }

  async hasCachedGroupKey(siteId: string, group: string): Promise<boolean> {
    const cached = await this.secrets.readGroupToken(siteId, group)
    return Boolean(cached && !isMaskedOrInvalidKey(cached))
  }

  async invalidateGroupKey(siteId: string, group: string): Promise<void> {
    await this.secrets.deleteGroupToken(siteId, group)
  }

  async removeSiteTokens(siteId: string): Promise<void> {
    await this.secrets.deleteSite(siteId)
  }

  async getOrCreateGroupKey(
    siteId: string,
    group: string,
    client: NewApiClient,
    signal?: AbortSignal,
  ): Promise<string> {
    const existingLocal = await this.secrets.readGroupToken(siteId, group)
    if (existingLocal && !isMaskedOrInvalidKey(existingLocal)) return ensureSkPrefix(existingLocal)

    const lockKey = `${siteId}\0${group}`
    const pending = this.inflight.get(lockKey)
    if (pending) return pending
    const task = this.resolveRemoteOrCreate(siteId, group, client, signal).finally(() => {
      this.inflight.delete(lockKey)
    })
    this.inflight.set(lockKey, task)
    return task
  }


  /** Create a replacement token even when an enabled remote row with the same name still exists. */
  async createFreshGroupKey(siteId: string, group: string, client: NewApiClient, signal?: AbortSignal): Promise<string> {
    const key = await client.createGroupToken(group, buildManagedTokenName(group), signal)
    await this.secrets.writeGroupToken(siteId, group, key)
    return key
  }

  private async resolveRemoteOrCreate(
    siteId: string,
    group: string,
    client: NewApiClient,
    signal?: AbortSignal,
  ): Promise<string> {
    const tokenName = buildManagedTokenName(group)
    const nowSec = Math.floor(Date.now() / 1000)
    const remoteMatches = await client.findTokensByName(tokenName, signal)
    const usableRemote = remoteMatches
      .filter((t) => {
        if (t.status !== 1) return false
        if (t.group && t.group !== group) return false
        if (typeof t.expired_time === 'number' && t.expired_time > 0 && t.expired_time <= nowSec) return false
        return true
      })
      .sort((a, b) => b.id - a.id)[0]

    let remoteKey: string | undefined
    if (usableRemote) {
      remoteKey = !isMaskedOrInvalidKey(usableRemote.key)
        ? ensureSkPrefix(usableRemote.key!)
        : await client.getTokenKey(usableRemote.id, signal)
    }
    if (usableRemote && !remoteKey) {
      throw new NewApiError(
        `已发现分组令牌 ${tokenName}，但无法通过接口读取明文 Key。请关闭站点令牌脱敏，或检查个人访问令牌是否具备 api_key:reveal 权限；处理后回到设置页重新同步。`,
        'MASKED_TOKEN_KEY',
      )
    }
    const finalKey = remoteKey ?? await client.createGroupToken(group, tokenName, signal)
    await this.secrets.writeGroupToken(siteId, group, finalKey)
    return finalKey
  }

  /** Replay an inference attempt once after evicting a credential rejected with 401. */
  async with401SelfHeal<T>(params: {
    siteId: string
    group: string
    client: NewApiClient
    signal?: AbortSignal
    attempt: (skKey: string, isRetry: boolean) => Promise<T>
    isUnauthorizedResult?: (result: T) => boolean
    isUnauthorizedError?: (error: unknown) => boolean
  }): Promise<T> {
    const { siteId, group, client, signal, attempt, isUnauthorizedResult, isUnauthorizedError } = params
    const firstKey = await this.getOrCreateGroupKey(siteId, group, client, signal)
    const heal = async () => {
      await this.invalidateGroupKey(siteId, group)
      let freshKey = await this.getOrCreateGroupKey(siteId, group, client, signal)
      if (freshKey === firstKey) {
        freshKey = await client.createGroupToken(group, buildManagedTokenName(group), signal)
        await this.secrets.writeGroupToken(siteId, group, freshKey)
      }
      return freshKey
    }
    try {
      const firstResult = await attempt(firstKey, false)
      if (!isUnauthorizedResult?.(firstResult)) return firstResult
      return await attempt(await heal(), true)
    } catch (error) {
      const shouldHeal = isUnauthorizedError?.(error) ?? (error instanceof NewApiError && error.status === 401)
      if (!shouldHeal) throw error
      return await attempt(await heal(), true)
    }
  }
}
