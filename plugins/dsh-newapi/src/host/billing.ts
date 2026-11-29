import type { AccountBalanceSnapshot } from '../protocol.js'
import type { NewApiClient } from './pat-client.js'

export const DEFAULT_QUOTA_PER_UNIT = 500_000
export const DEFAULT_BALANCE_DEBOUNCE_MS = 5_000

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

/**
 * Throttled/debounced real-balance refresher (`onFinish` 5s trailing debounce, no background polling).
 */
export class DebouncedBalanceTracker {
  private readonly debounceMs: number
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly snapshots = new Map<string, AccountBalanceSnapshot>()
  private readonly onUpdated?: (siteId: string, snapshot: AccountBalanceSnapshot) => void

  constructor(options?: {
    debounceMs?: number
    onUpdated?: (siteId: string, snapshot: AccountBalanceSnapshot) => void
  }) {
    this.debounceMs = options?.debounceMs ?? DEFAULT_BALANCE_DEBOUNCE_MS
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
    const existingTimer = this.timers.get(siteId)
    if (existingTimer) {
      clearTimeout(existingTimer)
      this.timers.delete(siteId)
    }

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

  scheduleOnFinishRefresh(
    siteId: string,
    client: NewApiClient,
    quotaPerUnit?: number,
    displayInCurrency?: boolean,
  ): void {
    const prev = this.timers.get(siteId)
    if (prev) clearTimeout(prev)

    const timer = setTimeout(() => {
      this.timers.delete(siteId)
      void this.refreshNow(siteId, client, quotaPerUnit, displayInCurrency).catch(() => {
        // Retain last known balance snapshot on transient network hiccups
      })
    }, this.debounceMs)

    if (typeof (timer as any).unref === 'function') {
      ;(timer as any).unref()
    }
    this.timers.set(siteId, timer)
  }

  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
  }
}
