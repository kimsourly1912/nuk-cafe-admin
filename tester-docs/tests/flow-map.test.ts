import { describe, expect, it } from 'vitest'
import type { MinimarkNode } from '../app/utils/flow-map'
import { flowStepBodies, withoutFlowSteps } from '../app/utils/flow-map'

/** A flow page's body, shaped as Nuxt Content stores it: the map, the journey, then the rest. */
const body: MinimarkNode[] = [
  ['h2', { id: 'the-flow-at-a-glance' }, 'The flow at a glance'],
  ['docs-flow-map', {}],
  ['h2', { id: 'the-journey-step-by-step' }, 'The journey, step by step'],
  ['steps', { level: '3' },
    ['h3', { id: 'first' }, 'First'],
    ['p', {}, 'One'],
    ['h3', { id: 'second' }, 'Second'],
    ['p', {}, 'Two'],
  ],
  ['h2', { id: 'data-before-and-after' }, 'Data before and after'],
]

describe('withoutFlowSteps', () => {
  it('leaves out the journey and its heading, and names the heading for the table of contents', () => {
    expect(withoutFlowSteps(body)).toEqual({
      nodes: [
        ['h2', { id: 'the-flow-at-a-glance' }, 'The flow at a glance'],
        ['docs-flow-map', {}],
        ['h2', { id: 'data-before-and-after' }, 'Data before and after'],
      ],
      headingId: 'the-journey-step-by-step',
    })
  })

  it('leaves the page body as it was, so the map\'s panel still reads every step', () => {
    const before = JSON.stringify(body)
    withoutFlowSteps(body)
    expect(JSON.stringify(body)).toBe(before)
    expect(flowStepBodies(body).map(step => step.anchor)).toEqual(['first', 'second'])
  })

  it('changes nothing on a page with no steps block', () => {
    const page: MinimarkNode[] = [['h2', { id: 'a' }, 'A'], ['p', {}, 'x']]
    expect(withoutFlowSteps(page)).toEqual({ nodes: page })
  })
})
