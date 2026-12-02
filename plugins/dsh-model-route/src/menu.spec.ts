import { describe, expect, it } from 'vitest'
import { groupModelMenuChoices, modelMenuDisplayName, modelMenuEffortLabel, modelMenuOfficialPriceLabel, modelMenuPriceLabel, modelMenuRowTitle, modelMenuShortName } from './menu.ts'
import { splitCatalogModelLabel } from './label.ts'
import { parseModelMenuChoices } from './catalog.ts'

const CATALOG = {
  groups: [
    {
      id: 'deepseek', name: 'DeepSeek',
      models: [
        { id: 'deepseek-chat', name: 'Chat', reasoning: { efforts: [{ id: 'off', name: '关闭' }, { id: 'high', name: '高' }] } },
        { id: 'deepseek-reasoner', name: 'Reasoner' },
      ],
    },
    { id: 'openai', models: [{ id: 'gpt-5' }] },
  ],
}

describe('model menu grouping', () => {
  it('translates standard effort ids without rewriting provider names or unknown ids', () => {
    expect(modelMenuEffortLabel({ id: 'high', name: 'high' }, 'zh-CN')).toBe('高')
    expect(modelMenuEffortLabel({ id: 'high', name: 'high' }, 'en-US')).toBe('High')
    expect(modelMenuEffortLabel({ id: 'high', name: 'Provider custom name' }, 'zh')).toBe('Provider custom name')
    expect(modelMenuEffortLabel({ id: 'custom', name: 'custom' }, 'zh')).toBe('custom')
  })
  it('groups catalog choices by provider with display names and short model labels', () => {
    const choices = parseModelMenuChoices(CATALOG)
    const groups = groupModelMenuChoices(choices, '')
    expect(groups.map(group => [group.provider, group.name, group.items.length])).toEqual([
      ['deepseek', 'DeepSeek', 2],
      ['openai', 'openai', 1],
    ])
    expect(groups[0]!.items.map(modelMenuShortName)).toEqual(['Chat', 'Reasoner'])
    expect(modelMenuShortName(groups[1]!.items[0]!)).toEqual('gpt-5')
  })

  it('filters groups by a case-insensitive query across label, model and provider', () => {
    const choices = parseModelMenuChoices(CATALOG)
    expect(groupModelMenuChoices(choices, '  reasoner ').map(group => group.provider)).toEqual(['deepseek'])
    expect(groupModelMenuChoices(choices, 'OPENAI').map(group => group.provider)).toEqual(['openai'])
    expect(groupModelMenuChoices(choices, 'chat').flatMap(group => group.items.map(item => item.model))).toEqual(['deepseek-chat'])
    expect(groupModelMenuChoices(choices, 'nothing-matches')).toEqual([])
  })

  it('matches a provider display name that differs from its id, case-insensitively', () => {
    // The label intentionally omits the display name, isolating the providerLabel channel.
    const labelled = [{ provider: 'p-id', model: 'm1', label: 'm1', providerLabel: 'Acme Cloud', efforts: [] }]
    expect(groupModelMenuChoices(labelled, 'acme')).toHaveLength(1)
    expect(groupModelMenuChoices(labelled, 'ACME CLOUD')).toHaveLength(1)
    expect(groupModelMenuChoices(labelled, 'p-id')).toHaveLength(1)
    expect(groupModelMenuChoices(labelled, 'unrelated')).toEqual([])
    // The group heading prefers providerLabel over the id.
    expect(groupModelMenuChoices(labelled, '')[0]!.name).toBe('Acme Cloud')
  })
})

describe('catalog model name prices', () => {
  const strike = (value: string) => [...value].map(ch => `${ch}\u0336`).join('')

  it('keeps Magpie-style brand suffixes in the title', () => {
    expect(splitCatalogModelLabel('GPT-6.2 Sol · KLARKXY')).toEqual({ displayName: 'GPT-6.2 Sol · KLARKXY' })
    expect(splitCatalogModelLabel('DeepSeek V4.1 Flash · KLARKXY')).toEqual({ displayName: 'DeepSeek V4.1 Flash · KLARKXY' })
  })

  it('splits an actual New API group price off the friendly title', () => {
    expect(splitCatalogModelLabel('GPT-6.2 Sol · $4.50/$9.0')).toEqual({
      displayName: 'GPT-6.2 Sol', priceLabel: '$4.50/$9.0',
    })
    expect(splitCatalogModelLabel('gpt-6-sol · $0')).toEqual({ displayName: 'gpt-6-sol', priceLabel: '$0' })
    expect(splitCatalogModelLabel('mock-gpt · $0.02/call')).toEqual({ displayName: 'mock-gpt', priceLabel: '$0.02/call' })
    expect(splitCatalogModelLabel('flex-model · No fixed price')).toEqual({
      displayName: 'flex-model', priceLabel: 'No fixed price',
    })
  })

  it('never leaves a struck official price without an actual billed figure', () => {
    expect(splitCatalogModelLabel(`gpt-6.2-asud · ${strike('$4.50/$9.0')}`)).toEqual({
      displayName: 'gpt-6.2-asud', priceLabel: 'No fixed price', officialPriceLabel: '$4.50/$9.0',
    })
    expect(splitCatalogModelLabel(`GPT-6.2 Sol · ${strike('$4.50/$9.0')} $0.41/$0.81`)).toEqual({
      displayName: 'GPT-6.2 Sol', priceLabel: '$0.41/$0.81', officialPriceLabel: '$4.50/$9.0',
    })
  })

  it('parses priced catalog names into menu choices and display helpers', () => {
    const choices = parseModelMenuChoices({
      groups: [{
        id: 'newapi-zoo-welfare', name: 'Zoo · GPT 福利(不降智)',
        models: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol · $1.35/$2.70' }],
      }],
    })
    expect(choices[0]).toMatchObject({
      model: 'gpt-6.2-sol', priceLabel: '$1.35/$2.70',
    })
    expect(modelMenuShortName(choices[0]!)).toBe('GPT-6.2 Sol · $1.35/$2.70')
    expect(modelMenuDisplayName(choices[0]!)).toBe('GPT-6.2 Sol')
    expect(modelMenuPriceLabel(choices[0]!)).toBe('$1.35/$2.70')
    expect(modelMenuOfficialPriceLabel(choices[0]!)).toBeUndefined()
  })

  it('disambiguates same-provider friendly names with the gateway id', () => {
    const choices = parseModelMenuChoices({
      groups: [{
        id: 'newapi-zoo-welfare', name: 'Zoo · GPT 福利(不降智)',
        models: [
          { id: 'gpt-5', name: 'GPT-5 · $1.50/$3.0' },
          { id: 'openai/gpt-5', name: 'GPT-5 · $1.50/$3.0' },
        ],
      }],
    })
    expect(modelMenuDisplayName(choices[0]!, choices)).toBe('GPT-5 (gpt-5)')
    expect(modelMenuDisplayName(choices[1]!, choices)).toBe('GPT-5 (openai/gpt-5)')
    expect(modelMenuDisplayName(choices[0]!, choices)).not.toBe(modelMenuDisplayName(choices[1]!, choices))
    expect(modelMenuPriceLabel(choices[0]!)).toBe('$1.50/$3.0')
    expect(modelMenuPriceLabel(choices[1]!)).toBe('$1.50/$3.0')
    expect(modelMenuRowTitle(choices[0]!, choices)).toContain('gpt-5')
    expect(modelMenuRowTitle(choices[1]!, choices)).toContain('openai/gpt-5')
  })
})
