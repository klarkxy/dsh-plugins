import { useState } from 'react'
import { AskButton } from './ask.tsx'
import type { DiagramEdge, DiagramNode, Diagram } from './flow-diagram.ts'
import type { AskHandler } from './followup.ts'
import type { ViewT } from './ui.tsx'

type Step = { node: DiagramNode; edge?: DiagramEdge }

// A list is lossless only for a single directed path. Model array order can
// differ from traversal order, and a separate cycle can have just one root.
export function flowSteps({ nodes, edges, groups }: Diagram): Step[] | null {
  if (groups.length || nodes.length < 2 || edges.length !== nodes.length - 1) return null
  const byId = new Map(nodes.map(node => [node.id, node]))
  const incoming = new Set<string>()
  const outgoing = new Map<string, DiagramEdge>()
  for (const edge of edges) {
    if (incoming.has(edge.target) || outgoing.has(edge.source)) return null
    incoming.add(edge.target)
    outgoing.set(edge.source, edge)
  }
  const steps: Step[] = []
  let node = nodes.find(item => !incoming.has(item.id))
  while (node) {
    const edge = outgoing.get(node.id)
    steps.push({ node, edge })
    node = edge ? byId.get(edge.target) : undefined
  }
  return steps.length === nodes.length ? steps : null
}

// Keep spatial layouts and explicitly styled connections visible initially.
export function preferDiagram(steps: Step[]) {
  const first = steps[0]!.node
  return (!steps.every(({ node }) => node.x === first.x)
    && !steps.every(({ node }) => node.y === first.y))
    || steps.some(({ edge }) => edge && ((edge.flow ?? 'none') !== 'none' || (edge.style ?? 'solid') !== 'solid' || (edge.width ?? 2) !== 2))
}

type FlowStepsProps = {
  steps: Step[]
  selected: string
  onSelect?: (id: string) => void
  ask?: AskHandler
  t: ViewT
}

export function FlowSteps({ steps, selected, onSelect, ask, t }: FlowStepsProps) {
  // Settled answers can still be inspected without editing the bound value.
  const [inspected, setInspected] = useState<string>()
  const open = onSelect ? selected : inspected ?? selected
  const compact = steps.length <= 4 && steps.every(({ node, edge }) =>
    !edge?.label && !node.detail && [...node.label].length <= 12)
  return <ol className="dvui-flow-steps" data-compact={compact || undefined} aria-label={t('Steps')}>
    {steps.map(({ node, edge }, index) => {
      const { id, label, detail = '', tone, emphasis } = node
      const expanded = open === id
      const canExpand = !!(detail || ask)
      const active = selected === id
      const next = expanded ? '' : id
      const content = <>
        <span className="dvui-flow-number" aria-hidden="true">{index + 1}</span>
        <span className="dvui-flow-heading">
          <span className="dvui-flow-name">{label}</span>
          {edge?.label ? <span className="dvui-flow-transition" data-tone={edge.tone}>{edge.label}</span> : null}
        </span>
        {canExpand && !compact ? <span className="dvui-flow-chevron" aria-hidden="true" /> : null}
      </>
      return <li key={id} data-tone={tone} data-emphasis={emphasis || undefined} data-selected={active || undefined}>
        {canExpand || onSelect
          ? <button type="button" className="dvui-flow-step" aria-expanded={canExpand ? expanded : undefined}
              aria-pressed={onSelect ? active : undefined} onClick={() => (onSelect ?? setInspected)(next)}>
              {content}
            </button>
          : <div className="dvui-flow-step">{content}</div>}
        {expanded && canExpand ? <div className="dvui-flow-note">
          {detail && <span>{detail}</span>}
          <AskButton ask={ask} element={{ label, detail }} t={t} />
        </div> : null}
      </li>
    })}
  </ol>
}
