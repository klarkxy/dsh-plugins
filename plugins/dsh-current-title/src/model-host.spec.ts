import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { AUXILIARY_MODEL_SERVICE } from '@klarkxy/dsh-plugin-kit/contracts'
import { resolveFeatureModel } from '@klarkxy/dsh-plugin-kit'
import { resolveConversationModel } from './generate.ts'
import { inject as titleInject } from './index.ts'
import { inject as commitInject } from '../../dsh-git-commit/src/index.ts'

describe('feature model service injection', () => {
  it('title resolves request.route, pending, recorded and default selections on its declared Cordis services without auxiliary model', async () => {
    const root = new Context()
    const requestRoute = { provider: 'request', model: 'request-model' }
    const pendingRoute = { provider: 'pending', model: 'pending-model', reasoningEffort: 'high' }
    const recordedRoute = { provider: 'recorded', model: 'recorded-model', reasoningEffort: 'low' }
    const defaultRoute = { provider: 'default', model: 'default-model' }
    let pending: typeof pendingRoute | undefined = pendingRoute
    let live = true
    try {
      await root.plugin({ name: 'model-services', apply(ctx: Context) {
        const provide = ctx.provide.bind(ctx) as (name: string, value: unknown) => void
        provide(AUXILIARY_MODEL_SERVICE, { current: () => ({ provider: 'aux', model: 'aux-model' }) })
        provide('agents', { get: () => live ? { session: {
          requestHeader: () => ({ config: recordedRoute }),
        } } : undefined })
        provide('sessionProjections', { stateOf: () => ({ pending }) })
        provide('agentDefaultModel', { currentSelection: () => defaultRoute })
        for (const key of titleInject) {
          if (!['agents', 'sessionProjections', 'agentDefaultModel'].includes(key)) provide(key, {})
        }
      } })
      let host: Context | undefined
      await root.plugin({ name: 'title', inject: [...titleInject], apply(ctx: Context) { host = ctx } })
      expect(host).toBeDefined()
      expect(resolveConversationModel(host, 's', requestRoute)).toEqual(requestRoute)
      expect(resolveConversationModel(host, 's')).toEqual({ provider: 'pending', model: 'pending-model' })
      pending = undefined
      expect(resolveConversationModel(host, 's')).toEqual({ provider: 'recorded', model: 'recorded-model' })
      live = false
      expect(resolveConversationModel(host, 's')).toEqual(defaultRoute)
      expect(resolveConversationModel(host)).toEqual(defaultRoute)
    } finally {
      await root.fiber.dispose()
    }
  })

  it('commit resolves pending, recorded and default selections on its declared Cordis services', async () => {
    const root = new Context()
    const pendingRoute = { provider: 'pending', model: 'pending-model', reasoningEffort: 'high' }
    const recordedRoute = { provider: 'recorded', model: 'recorded-model', reasoningEffort: 'low' }
    const defaultRoute = { provider: 'default', model: 'default-model' }
    let pending: typeof pendingRoute | undefined = pendingRoute
    let defaults = false
    let live = true
    try {
      await root.plugin({ name: 'model-services', apply(ctx: Context) {
        const provide = ctx.provide.bind(ctx) as (name: string, value: unknown) => void
        provide('agents', { get: () => live ? { session: {
          requestHeader: () => ({ config: recordedRoute, adapterDefaults: { reasoningEffort: defaults } }),
        } } : undefined })
        provide('sessionProjections', { stateOf: () => ({ pending }) })
        provide('agentDefaultModel', { currentSelection: () => defaultRoute })
        for (const key of commitInject) {
          if (!['agents', 'sessionProjections', 'agentDefaultModel'].includes(key)) provide(key, {})
        }
      } })
      let host: Context | undefined
      await root.plugin({ name: 'commit', inject: [...commitInject], apply(ctx: Context) { host = ctx } })
      expect(host).toBeDefined()
      expect(resolveFeatureModel(host, undefined, 's')).toEqual(pendingRoute)
      pending = undefined
      expect(resolveFeatureModel(host, undefined, 's')).toEqual(recordedRoute)
      defaults = true
      expect(resolveFeatureModel(host, undefined, 's')).toEqual({ provider: 'recorded', model: 'recorded-model' })
      live = false
      expect(resolveFeatureModel(host, undefined, 's')).toEqual(defaultRoute)
      expect(resolveFeatureModel(host, undefined)).toEqual(defaultRoute)
      expect(resolveFeatureModel(host, { provider: 'page', model: 'page-model' }, 's')).toEqual({ provider: 'page', model: 'page-model' })
    } finally {
      await root.fiber.dispose()
    }
  })
})
