/**
 * Host entry for `@klarkxy/dsh-doro-mode`.
 *
 * Provides the host-plane `ctx.doroMode` coordinator service (consumed by
 * `@klarkxy/dsh-doro-mode/registry` inside `preset-doro`) and mounts the
 * authenticated settings RPC channel when `webServer` + `connection` exist.
 */
import type { Context } from '@deepseek-ai/cordis'
import { registerHostRpc, type HostRpcContext } from '@klarkxy/dsh-plugin-kit/host-rpc'
import { installPluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { CHANNEL, PLUGIN_NAME } from './contracts.ts'
import { DoroModeService } from './service.ts'

export { DoroModeService } from './service.ts'
export * from './contracts.ts'

export const name = PLUGIN_NAME

export function apply(ctx: Context): void {
  const logger = installPluginLogger(ctx, PLUGIN_NAME, { forwardHostWarnError: false })
  const service = new DoroModeService(ctx, { logger })

  ctx.inject(['webServer', 'connection'], (webCtx) => {
    webCtx.effect(() => registerHostRpc(
      webCtx as unknown as HostRpcContext,
      CHANNEL,
      async (endpoint, payload, signal) => {
        try {
          if (endpoint === 'status.get') {
            return { ok: true, value: await service.getSnapshot(signal) }
          }
          if (endpoint === 'binary.probe') {
            return { ok: true, value: await service.probeBinary(signal) }
          }
          if (endpoint === 'config.update') {
            return { ok: true, value: await service.updateConfig(payload, signal) }
          }
          if (endpoint === 'binary.install') {
            return { ok: true, value: await service.installFromReleases(signal) }
          }
          throw new Error(`Unknown endpoint: ${endpoint}`)
        } catch (error) {
          logger.warn('rpc.rejected', 'Doro Mode RPC request failed.', error, { endpoint })
          return {
            ok: false,
            error: {
              code: 'doro-mode/rejected',
              message: error instanceof Error ? error.message : String(error),
            },
          }
        }
      },
      { logger },
    ), 'doro-mode.rpc')
  })
}
