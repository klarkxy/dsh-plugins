import Schema from '@deepseek-ai/schemastery'

export interface CustomAgentConfig {
  id: string
  name?: string
  command: string
  args?: string[]
}

export interface PluginConfig {
  customAgents?: CustomAgentConfig[]
}

export const Config = Schema.object({
  customAgents: Schema.array(Schema.object({
    id: Schema.string(),
    name: Schema.string(),
    command: Schema.string(),
    args: Schema.array(Schema.string()).default([]),
  })).default([]),
})

export function normalizeCustomAgents(input: readonly CustomAgentConfig[] | undefined): Required<CustomAgentConfig>[] {
  const result: Required<CustomAgentConfig>[] = []
  const seen = new Set<string>()
  for (const raw of input ?? []) {
    const id = String(raw.id ?? '').trim()
    if (!/^[a-z0-9][a-z0-9_-]{0,48}$/.test(id)) throw new Error(`Invalid custom ACP agent id "${id}". Use lowercase letters, digits, dash, or underscore.`)
    if (seen.has(id)) throw new Error(`Duplicate custom ACP agent id "${id}".`)
    seen.add(id)
    const command = String(raw.command ?? '').trim()
    if (!command) throw new Error(`Custom ACP agent "${id}" has no command.`)
    const name = String(raw.name ?? '').trim() || id
    const args = Array.isArray(raw.args) ? raw.args.map(String) : []
    result.push({ id, name, command, args })
  }
  return result
}
