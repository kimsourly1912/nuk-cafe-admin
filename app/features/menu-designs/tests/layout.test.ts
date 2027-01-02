import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import type { DesignSize, DesignTemplate } from '#shared/contracts/menu-designs'
import { DESIGN_SIZES, DESIGN_TEMPLATES, menuDesignContentSchema } from '#shared/contracts/menu-designs'
import { pageHeight, smallestText } from '../utils/design'
import { fillTemplate } from '../utils/templates'
import { countingMeasure, menuBlocks, menuOf } from './fixture'

// How a template fits the menu (D345): the largest text at which all of it fits, and never letters
// under 2 mm on paper. Ids of this fixture aren't record ids, so the schema is checked without them.

const facts = { name: 'NUK Cafe', address: 'Riverside, Phnom Penh', hours: 'Every day, 7:00 AM to 8:00 PM' }

function filled(template: DesignTemplate, count: number, size: DesignSize = 'a4', named = facts) {
  const menu = menuOf(count)
  const measure = countingMeasure(menu)
  const { design, leftOut } = fillTemplate({ template, size, palette: 'coffee', facts: named, menu, measure })
  const blocks = menuBlocks(design)
  return { design, leftOut, blocks, measured: measure.blocks(blocks), shown: blocks.flatMap(block => block.itemIds), menu }
}
const WHOLE_MENU = DESIGN_TEMPLATES.filter(template => template !== 'offer')

describe.each(WHOLE_MENU)('the %s template', (template) => {
  it.each([0, 3, 35, 150])('with %i items: nothing overlaps, runs off the page or is lost silently', (count) => {
    const { design, blocks, measured, shown, leftOut } = filled(template, count)
    const bottom = pageHeight(design.size)
    const boxes = blocks.map((block, i) => ({ x: block.x, right: block.x + block.w, top: block.y, bottom: block.y + measured[i]!.head + measured[i]!.lines.reduce((sum, line) => sum + line.height, 0) }))
    for (const box of boxes) {
      expect(box.bottom).toBeLessThanOrEqual(bottom + 0.01)
      expect(box.right).toBeLessThanOrEqual(100)
      for (const other of boxes) {
        if (other !== box && box.x < other.right && other.x < box.right) expect(box.bottom <= other.top + 0.01 || other.bottom <= box.top + 0.01).toBe(true)
      }
    }
    expect(new Set(shown).size).toBe(shown.length)
    expect(shown.length + leftOut).toBe(count)
    for (const block of blocks) expect(block.fontSize).toBeGreaterThanOrEqual(smallestText(design.size))
  })

  it('shows all of 35 items on A4, and a shorter menu in larger text', () => {
    expect(filled(template, 35).leftOut).toBe(0)
    expect(filled(template, 3).blocks[0]!.fontSize).toBeGreaterThanOrEqual(filled(template, 35).blocks[0]!.fontSize)
  })
})

describe('fitting', () => {
  it('2 mm letters are the floor on every paper, whatever it is called on screen', () => {
    // Capitals are 70% of the font's size.
    const letters = (size: DesignSize, widthMm: number) => smallestText(size) / 100 * widthMm * 0.7
    for (const [size, width] of [['a4', 210], ['a4-wide', 297], ['a3', 297], ['a5', 148]] as const) expect(letters(size, width)).toBeCloseTo(2, 1)
  })

  it('leaves the last items off a page too small for 150, and says how many', () => {
    const { leftOut, shown, menu } = filled('classic', 150, 'a5')
    expect(leftOut).toBeGreaterThan(0)
    const order = menu.categories.flatMap(category => category.items.map(item => item.id))
    expect(shown).toEqual(order.slice(0, shown.length))
  })

  it('a menu of 3 takes the whole width, in larger text than two columns allow', () => {
    const { blocks } = filled('classic', 3)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.w).toBe(80)
    expect(blocks[0]!.fontSize).toBeGreaterThan(1.72)
  })

  it('never puts text across the fold', () => {
    for (const count of [3, 35, 150]) for (const block of filled('folded', count).blocks) expect(block.x + block.w <= 33.4 || block.x >= 33.3).toBe(true)
  })

  it('one long category goes over both columns, its title once and its lines side by side', () => {
    const whole = menuOf(40)
    const menu = { categories: [{ ...whole.categories[0]!, items: whole.categories.flatMap(category => category.items) }] }
    const { design } = fillTemplate({ template: 'simple', size: 'a4', palette: 'coffee', facts, menu, measure: countingMeasure(menu) })
    const [left, right] = menuBlocks(design)
    expect([left!.showTitle, right!.showTitle]).toEqual([true, false])
    expect(right!.y).toBeCloseTo(left!.y + 2.6 * left!.fontSize, 1)
  })

  it('a post shows the first category only', () => {
    for (const size of ['square', 'story'] as const) {
      const { shown, leftOut, menu } = filled('board', 35, size)
      const first = menu.categories[0]!.items.map(item => item.id)
      expect(shown).toEqual(first)
      expect(leftOut).toBe(35 - first.length)
    }
  })
})

describe('every template on every size', () => {
  it.each(DESIGN_SIZES)('%s: a design the contract takes, with and without a menu, a photo and an address', (size) => {
    for (const template of DESIGN_TEMPLATES) {
      for (const count of [0, 1, 35]) {
        const { design } = filled(template, count, size, count ? facts : { name: '', address: '', hours: '' })
        // Every rule but the ids', which here are words.
        const ids = crypto.randomUUID()
        const checked = JSON.parse(JSON.stringify(design).replace(/"(?:item|category)-\d+"/g, `"${ids}"`)) as unknown
        const result = v.safeParse(menuDesignContentSchema, checked)
        expect(result.issues?.map(issue => `${template} ${count}: ${v.getDotPath(issue)} ${issue.message}`)).toBeUndefined()
        expect(design.untouched).toBe(true)
      }
    }
  })

  it('a long cafe name gets smaller letters, and stays on its line', () => {
    const name = 'The Very Long Named Coffee House And Bakery Of Phnom Penh'
    const short = filled('classic', 3).design.things.find(thing => thing.type === 'text' && thing.text === facts.name)
    const long = filled('classic', 3, 'a4', { ...facts, name }).design.things.find(thing => thing.type === 'text' && thing.text === name)
    if (short?.type !== 'text' || long?.type !== 'text') throw new Error('The name is missing')
    expect(long.fontSize).toBeLessThan(short.fontSize)
    expect(name.length * 0.55 * long.fontSize).toBeLessThanOrEqual(long.w)
  })
})
