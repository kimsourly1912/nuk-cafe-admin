import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import type { MenuDesignContent } from '#shared/contracts/menu-designs'
import { createMenuDesignSchema, DESIGN_MAX_BYTES, designBytes, menuDesignContentSchema } from '#shared/contracts/menu-designs'
import { newId } from '#server/utils/ids'
import { designOf, menuThing, textThing } from './designs.fixture'

// What a design may hold (D345). The app and the server check with this one schema.

const accepts = (design: unknown) => v.safeParse(menuDesignContentSchema, design).success
const text = (id: number, change = {}) => textThing({ id: `t${id}`, ...change })

describe('a design\'s schema', () => {
  it('takes a design with one of everything', () => {
    const placed = { x: 0, y: 0, w: 20, turn: -8, opacity: 0.5, locked: true }
    expect(accepts(designOf([
      textThing(),
      { ...placed, id: 's1', type: 'shape', shape: 'circle', h: 20, fill: 'none', border: '#aabbcc', borderWidth: 0.5, radius: 0 },
      { ...placed, id: 'q1', type: 'qr' },
      { ...placed, id: 'k1', type: 'sticker', sticker: 'new' },
      { ...placed, id: 'p1', type: 'photo', itemId: newId(), radius: 50 },
      menuThing({ categoryId: newId(), itemIds: [newId()] }),
    ]))).toBe(true)
  })

  it.each<[string, unknown]>([
    ['an unknown key', { ...designOf(), html: '<b>x</b>' }],
    ['an unknown key in a thing', designOf([{ ...textThing(), href: 'https://x.example' } as never])],
    ['an unknown kind of thing', designOf([{ ...textThing(), type: 'image', src: 'https://x.example/a.png' } as never])],
    ['a name in a menu block', designOf([{ ...menuThing({ categoryId: newId(), itemIds: [] }), title: 'Coffee' } as never])],
    ['a price in a menu block', designOf([{ ...menuThing({ categoryId: newId(), itemIds: [] }), priceMinor: 100 } as never])],
    ['NaN', designOf([textThing({ x: Number.NaN })])],
    ['infinity', designOf([textThing({ fontSize: Number.POSITIVE_INFINITY })])],
    ['a number out of range', designOf([textThing({ x: 401 })])],
    ['a number as text', designOf([textThing({ x: '10' as never })])],
    ['a size that isn\'t listed', designOf([], { size: 'a2' as never })],
    ['a template that isn\'t listed', designOf([], { template: 'mine' as never })],
    ['a palette that isn\'t listed', designOf([], { palette: 'pink' as never })],
    ['a font that isn\'t listed', designOf([textThing({ font: 'Comic Sans' as never })])],
    ['a color by name', designOf([textThing({ color: 'red' })])],
    ['a url as a color', designOf([], { background: 'url(https://x.example/a.png)' })],
    ['a short hex color', designOf([textThing({ color: '#fff' })])],
    ['more than 300 characters', designOf([textThing({ text: 'x'.repeat(301) })])],
    ['two things with one id', designOf([text(1), text(1)])],
    ['an id that isn\'t short and plain', designOf([textThing({ id: '"><script>' })])],
    ['an item id that isn\'t one', designOf([menuThing({ categoryId: newId(), itemIds: ['latte'] })])],
  ])('refuses %s', (_, design) => {
    expect(accepts(design)).toBe(false)
  })

  it('takes 150 things and refuses 151', () => {
    expect(accepts(designOf(Array.from({ length: 150 }, (_, i) => text(i))))).toBe(true)
    expect(accepts(designOf(Array.from({ length: 151 }, (_, i) => text(i))))).toBe(false)
  })

  it('refuses a design over 64 KB, counted in bytes', () => {
    const khmer = (count: number): MenuDesignContent => designOf(Array.from({ length: count }, (_, i) => text(i, { text: 'ក'.repeat(300) })))
    const fits = khmer(58)
    const over = khmer(75)
    expect(designBytes(fits)).toBeLessThanOrEqual(DESIGN_MAX_BYTES)
    expect(accepts(fits)).toBe(true)
    // Characters alone wouldn't catch it.
    expect(JSON.stringify(over).length).toBeLessThan(DESIGN_MAX_BYTES)
    expect(accepts(over)).toBe(false)
  })

  it('keeps HTML and addresses in a text as the text they are', () => {
    const words = '<img src=x onerror=alert(1)> https://x.example'
    expect(v.parse(menuDesignContentSchema, designOf([textThing({ text: words })])).things[0]).toMatchObject({ text: words })
  })

  it('a name is 1 to 60 characters', () => {
    const named = (name: string) => v.safeParse(createMenuDesignSchema, { name, branchId: newId(), design: designOf() }).success
    expect([named(''), named('  '), named('x'), named('x'.repeat(60)), named('x'.repeat(61))]).toEqual([false, false, true, true, false])
  })
})
