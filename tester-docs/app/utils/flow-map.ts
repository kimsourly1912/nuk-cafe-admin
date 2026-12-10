/**
 * A flow page's steps, cut from its body (D304), so the map's side panel shows a step's own
 * Markdown and nothing is written twice. Nuxt Content stores a body as minimark: a node is a
 * string, or `[tag, props, ...children]`.
 */
export type MinimarkNode = string | [string, Record<string, unknown>, ...MinimarkNode[]]

export interface FlowStepBody {
  /** The heading's id, for "Show in page". */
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

/** Each step of the page's `::steps` block, in order; empty when the page has none. */
export function flowStepBodies(nodes: MinimarkNode[]): FlowStepBody[] {
  const steps: FlowStepBody[] = []
  for (const node of findSteps(nodes) ?? []) {
    if (typeof node !== 'string' && node[0] === 'h3') steps.push({ anchor: String(node[1].id ?? ''), nodes: [] })
    else steps.at(-1)?.nodes.push(node)
  }
  return steps
}
