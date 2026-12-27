import { describe, expect, it } from 'vitest'
import { buildProbeReport, listModelFields, planFieldWrite } from './probe.ts'

const ROUTE_NODE = {
  type: 'object',
  properties: { provider: { type: 'string' }, model: { type: 'string' }, reasoningEffort: { type: 'string' } },
}

describe('buildProbeReport', () => {
  it('collects only namespaces that expose model-route fields', () => {
    const report = buildProbeReport([
      { ns: 'plain-plugin', schema: { type: 'object', properties: { title: { type: 'string' } } }, value: {} },
      { ns: 'router-plugin', schema: { type: 'object', properties: { summary: ROUTE_NODE } }, value: { summary: { provider: 'a', model: 'b' } } },
    ])
    expect(report.totalNamespaces).toBe(2)
    expect(report.namespacesWithModelFields).toBe(1)
    expect(report.entries).toEqual([{
      ns: 'router-plugin',
      fields: [{ path: ['summary'], via: 'shape', current: { provider: 'a', model: 'b' } }],
    }])
    expect(report.selfTest.extraKey).toBe('absent')
    expect(report.selfTest.role).toBe('absent')
  })

  it('reports both self-test channels from the hub namespace', () => {
    const report = buildProbeReport([{
      ns: '@klarkxy/dsh-model-hub',
      schema: {
        type: 'object',
        properties: {
          selfTestMeta: { ...ROUTE_NODE, 'x-model-route': { purpose: 'self-test-meta' } },
          selfTestRole: { ...ROUTE_NODE },
        },
      },
      value: {},
    }])
    expect(report.selfTest.extraKey).toBe('marker')
    expect(report.selfTest.role).toBe('shape')
    expect(report.selfTest.ownSchema).toBeTruthy()
  })
})

describe('listModelFields', () => {
  it('carries the descriptor revision for write CAS', () => {
    const entries = listModelFields([
      { ns: 'plain-plugin', schema: { type: 'object' }, value: {}, revision: 3 },
      { ns: 'router-plugin', schema: { type: 'object', properties: { summary: ROUTE_NODE } }, value: { summary: { provider: 'a', model: 'b' } }, revision: 7 },
    ])
    expect(entries).toEqual([{
      ns: 'router-plugin',
      revision: 7,
      fields: [{ path: ['summary'], via: 'shape', current: { provider: 'a', model: 'b' } }],
    }])
  })

  it('excludes native DSH 0.4 auxiliary-model namespaces without crashing on policy strings', () => {
    const auxSchema = {
      type: 'object',
      properties: {
        model: { oneOf: [{ const: 'automatic' }, { type: 'object', properties: { provider: { type: 'string' }, model: { type: 'string' } } }] },
        reasoningEffort: { type: 'string' },
      },
    }
    const slotSchema = {
      type: 'object',
      properties: {
        model: { oneOf: [{ const: 'auxiliary' }, { const: 'primary' }, { type: 'object', properties: { provider: { type: 'string' }, model: { type: 'string' } } }] },
        reasoningEffort: { type: 'string' },
      },
    }
    const descriptors = [
      { ns: 'auxiliary-model', autoGenerate: false, schema: auxSchema, value: { model: 'automatic' }, revision: 1 },
      { ns: 'auxiliary-model-session-title', autoGenerate: false, schema: slotSchema, value: { model: 'primary', reasoningEffort: 'low' }, revision: 2 },
      { ns: 'router-plugin', schema: { type: 'object', properties: { summary: ROUTE_NODE } }, value: { summary: { provider: 'a', model: 'b' } }, revision: 7 },
    ]
    expect(listModelFields(descriptors).map(entry => entry.ns)).toEqual(['router-plugin'])
    const report = buildProbeReport(descriptors)
    expect(report.totalNamespaces).toBe(3)
    expect(report.namespacesWithModelFields).toBe(1)
  })
})

describe('planFieldWrite', () => {
  const entries = listModelFields([
    { ns: 'router-plugin', schema: { type: 'object', properties: { summary: ROUTE_NODE } }, value: {}, revision: 7 },
    { ns: 'no-effort', schema: { type: 'object', properties: { target: { type: 'object', properties: { provider: { type: 'string' }, model: { type: 'string' } } } } }, value: {}, revision: 2 },
  ])

  it('omits reasoningEffort when the target schema does not support reasoning', () => {
    expect(planFieldWrite(entries, { ns: 'no-effort', path: ['target'], route: { provider: 'p', model: 'm', reasoningEffort: 'high' }, expectedRevision: 2 }))
      .toEqual({ ns: 'no-effort', expectedRevision: 2, ops: [{ op: 'set', path: ['target'], value: { provider: 'p', model: 'm' } }] })
  })

  it('sets a normalized concrete route with the descriptor revision', () => {
    expect(planFieldWrite(entries, { ns: 'router-plugin', path: ['summary'], route: { provider: ' p ', model: 'm', reasoningEffort: 'high' }, expectedRevision: 7 }))
      .toEqual({ ns: 'router-plugin', expectedRevision: 7, ops: [{ op: 'set', path: ['summary'], value: { provider: 'p', model: 'm', reasoningEffort: 'high' } }] })
  })

  it('unsets an empty route back to the schema default', () => {
    expect(planFieldWrite(entries, { ns: 'router-plugin', path: ['summary'], route: { provider: '', model: '' }, expectedRevision: 7 }).ops)
      .toEqual([{ op: 'unset', path: ['summary'] }])
  })

  it('requires the caller revision and rejects malformed revisions', () => {
    expect(() => planFieldWrite(entries, { ns: 'router-plugin', path: ['summary'], route: {} })).toThrow('expected revision')
    for (const revision of [-1, 1.5, NaN, '7']) {
      expect(() => planFieldWrite(entries, { ns: 'router-plugin', path: ['summary'], route: {}, expectedRevision: revision })).toThrow('Invalid revision')
    }
  })

  it('refuses non-model keys, unknown namespaces and malformed references', () => {
    expect(() => planFieldWrite(entries, { ns: 'router-plugin', path: ['title'], route: {} })).toThrow(/Not a detected model field/)
    expect(() => planFieldWrite(entries, { ns: 'other', path: ['summary'], route: {} })).toThrow(/Not a detected model field/)
    expect(() => planFieldWrite(entries, { ns: '', path: ['summary'], route: {} })).toThrow(/Invalid field reference/)
    expect(() => planFieldWrite(entries, { ns: 'router-plugin', path: [], route: {} })).toThrow(/Not a detected model field/)
    expect(() => planFieldWrite(entries, null)).toThrow(/Invalid field reference/)
  })
})
