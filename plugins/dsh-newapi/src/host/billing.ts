import type { AccountBalanceSnapshot } from '../protocol.js'
import type { NewApiClient } from './pat-client.js'

export const DEFAULT_QUOTA_PER_UNIT = 500_000
export function computeBalanceSnapshot(params: {
  siteId: string
  username?: string
  defaultGroup?: string
  quota: number
  usedQuota: number
  quotaPerUnit?: number
  displayInCurrency?: boolean
  now?: number
}): AccountBalanceSnapshot {
  const unit =
    typeof params.quotaPerUnit === 'number' && params.quotaPerUnit > 0
      ? params.quotaPerUnit
      : DEFAULT_QUOTA_PER_UNIT

  return {
    siteId: params.siteId,
    username: params.username,
    defaultGroup: params.defaultGroup || 'default',
    quota: params.quota,
    usedQuota: params.usedQuota,
    quotaPerUnit: unit,
    displayInCurrency: params.displayInCurrency ?? true,
    balanceUsd: Math.round((params.quota / unit) * 10_000) / 10_000,
    usedUsd: Math.round((params.usedQuota / unit) * 10_000) / 10_000,
    updatedAt: params.now ?? Date.now(),
  }
}

/** Real-balance snapshot tracker refreshed explicitly by site syncs. */
export class DebouncedBalanceTracker {
  private readonly snapshots = new Map<string, AccountBalanceSnapshot>()
  private readonly onUpdated?: (siteId: string, snapshot: AccountBalanceSnapshot) => void

  constructor(options?: {
    onUpdated?: (siteId: string, snapshot: AccountBalanceSnapshot) => void
  }) {
    this.onUpdated = options?.onUpdated
  }

  getBalance(siteId: string): AccountBalanceSnapshot | undefined {
    return this.snapshots.get(siteId)
  }

  async refreshNow(
    siteId: string,
    client: NewApiClient,
    quotaPerUnit?: number,
    displayInCurrency?: boolean,
    signal?: AbortSignal,
  ): Promise<AccountBalanceSnapshot> {
    const self = await client.getUserSelf(signal)
    const snap = computeBalanceSnapshot({
      siteId,
      username: self.display_name || self.username,
      defaultGroup: self.group,
      quota: self.quota,
      usedQuota: self.used_quota,
      quotaPerUnit,
      displayInCurrency,
    })
    this.snapshots.set(siteId, snap)
    this.onUpdated?.(siteId, snap)
    return snap
  }
}
