/**
 * A flow page's steps, cut from its body (D304), so the map's side panel shows a step's own
 * Markdown and nothing is written twice. Nuxt Content stores a body as minimark: a node is a
 * string, or `[tag, props, ...children]`.
 */
export type MinimarkNode = string | [string, Record<string, unknown>, ...MinimarkNode[]]

export interface FlowStepBody {
  /** The heading's id: a link to it opens the step's panel. */
  anchor: string
  /** What follows the heading, up to the next step. */
  nodes: MinimarkNode[]
}

function findSteps(nodes: MinimarkNode[]): MinimarkNode[] | undefined {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    const [tag, , ...children] = node
    if (tag === 'steps') return children
    const found = findSteps(children)
    if (found) return found
  }
  return undefined
}

/**
 * A flow page's body as the page shows it (D304): without its journey, the top-level `::steps`
 * block and the `##` heading right above it. The map's panel is where a step is read; it keeps
 * reading the whole body through `flowStepBodies`. `headingId` is the dropped heading's id, for
 * leaving it out of the table of contents too.
 */
export function withoutFlowSteps(nodes: MinimarkNode[]): { nodes: MinimarkNode[], headingId?: string } {
  const at = nodes.findIndex(node => typeof node !== 'string' && node[0] === 'steps')
  if (at < 0) return { nodes }
  const before = nodes[at - 1]
  const heading = before !== undefined && typeof before !== 'string' && before[0] === 'h2' ? before : undefined
  const from = heading ? at - 1 : at
  return {
    nodes: [...nodes.slice(0, from), ...nodes.slice(at + 1)],
    headingId: heading ? String(heading[1].id ?? '') : undefined,
  }
}

/** Each step of the page's `::steps` block, in order; empty when the page has none. */
export function flowStepBodies(nodes: MinimarkNode[]): FlowStepBody[] {
  const steps: FlowStepBody[] = []
  for (const node of findSteps(nodes) ?? []) {
    if (typeof node !== 'string' && node[0] === 'h3') steps.push({ anchor: String(node[1].id ?? ''), nodes: [] })
    else steps.at(-1)?.nodes.push(node)
  }
  return steps
}
