import { describe, expect, it } from 'vitest'
import type { MenuDesignContent, MenuThing, ShapeThing, TextThing } from '#shared/contracts/menu-designs'
import { menuBlock, nextId, pageHeight } from '../utils/design'
import { hoursText } from '../utils/facts'
import { moved, scaled, turned } from '../utils/gestures'
import { emptyHistory, recorded, redone, undone, UNDO_STEPS } from '../utils/history'
import { indexMenu, menuView, missingFromMenu, notOnPage, withoutMissing } from '../utils/menu-view'
import { resized } from '../utils/resize'
import { menuOf } from './fixture'

const placed = { turn: 0, opacity: 1, locked: false }
const text = (change: Partial<TextThing> = {}): TextThing => ({ ...placed, id: 't1', type: 'text', x: 10, y: 20, w: 40, text: 'Hello', fontSize: 4, font: 'serif', color: '1', align: 'left', bold: false, ...change })
const box = (change: Partial<ShapeThing> = {}): ShapeThing => ({ ...placed, id: 's1', type: 'shape', shape: 'box', x: 0, y: 0, w: 100, h: 20, fill: '1', border: 'none', borderWidth: 0.5, radius: 0, ...change })
const design = (things: MenuDesignContent['things'], change: Partial<MenuDesignContent> = {}): MenuDesignContent => ({ size: 'a4', palette: 'coffee', background: '#ffffff', template: 'classic', untouched: false, things, ...change })

describe('another size', () => {
  it('a taller page spreads the things down and keeps their look', () => {
    const next = resized(design([text()], { size: 'square' }), 'story')
    expect(next.things[0]).toMatchObject({ x: 10, w: 40, fontSize: 4 })
    expect(next.things[0]!.y).toBeCloseTo(20 * pageHeight('story') / 100)
  })

  it('a shorter page shrinks them around its middle, and nothing falls off', () => {
    const next = resized(design([text({ y: 130 })]), 'square')
    const by = 100 / pageHeight('a4')
    expect(next.things[0]).toMatchObject({ x: expect.closeTo(10 * by + 50 * (1 - by), 2), y: expect.closeTo(130 * by, 2), fontSize: expect.closeTo(4 * by, 2) })
  })

  it('a band across the page stays across it, and a full page stays full', () => {
    const next = resized(design([box(), box({ id: 's2', h: pageHeight('a4') })]), 'story').things as ShapeThing[]
    expect(next.map(thing => [thing.x, thing.w])).toEqual([[0, 100], [0, 100]])
    expect(next[0]!.h).toBe(20)
    expect(next[1]!.h).toBeCloseTo(pageHeight('story'), 1)
  })
})

describe('undo', () => {
  it('goes back and forward, and a new change ends redo', () => {
    let history = recorded(recorded(emptyHistory<string>(), 'a'), 'b')
    const back = undone(history, 'c')!
    expect(back.value).toBe('b')
    expect(redone(back.history, back.value)!.value).toBe('c')
    history = recorded(back.history, 'b')
    expect(redone(history, 'd')).toBeNull()
    expect(undone(emptyHistory<string>(), 'a')).toBeNull()
  })

  it('keeps the last 80 steps', () => {
    let history = emptyHistory<number>()
    for (let i = 0; i < 100; i++) history = recorded(history, i)
    expect(UNDO_STEPS).toBe(80)
    expect(history.past).toHaveLength(80)
    expect(history.past[0]).toBe(20)
  })
})

describe('items that left the menu', () => {
  const menu = menuOf(4)
  const index = indexMenu(menu)
  const block = (itemIds: string[]): MenuThing => ({ ...menuBlock('category-0', itemIds, { bestItemIds: itemIds }), id: 'm1' })

  it('are skipped when drawn, and counted once each', () => {
    const page = design([block(['item-0', 'gone', 'item-1']), { ...placed, id: 'p1', type: 'photo', itemId: 'gone', radius: 0, x: 0, y: 0, w: 9 }])
    expect(menuView(block(['item-0', 'gone', 'item-1']), index).rows.map(row => row.id)).toEqual(['item-0', 'item-1'])
    expect(missingFromMenu(page, index)).toBe(1)
    expect(missingFromMenu(design([block(['item-0'])]), index)).toBe(0)
    const clean = withoutMissing(page, index)
    expect(clean.things).toHaveLength(1)
    expect(clean.things[0]).toMatchObject({ itemIds: ['item-0', 'item-1'], bestItemIds: ['item-0', 'item-1'] })
    expect(withoutMissing(design([block(['gone'])]), index).things).toEqual([])
  })

  it('the page knows how many items it doesn\'t show', () => {
    expect(notOnPage(design([block(['item-0'])]), menu)).toBe(3)
  })
})

describe('a menu block', () => {
  const menu = menuOf(4)
  const index = indexMenu(menu)
  const view = (change: Partial<MenuThing> = {}) => menuView({ ...menuBlock('category-0', ['item-0', 'item-1'], change), id: 'm1' }, index)

  it('puts shared sizes in columns under their names; pictures and other sizes name their own', () => {
    expect(view()).toMatchObject({ title: 'Category 0', headings: ['Small', 'Large'], rows: [{ prices: ['$2.00', ''] }, { prices: ['$2.50', '$3.00'] }] })
    expect(view({ layout: 'pictures' })).toMatchObject({ headings: [], rows: [{ prices: ['$2.00'] }, { prices: ['Small $2.50', 'Large $3.00'] }] })
    expect(view({ showSizes: false })).toMatchObject({ headings: [], rows: [{ prices: ['$2.00'] }, { prices: ['from $2.50'] }] })
  })

  it('has a photo only for an item that has one, and none when pictures are off', () => {
    expect(view().rows.map(row => row.photo)).toEqual(['/images/0-card.webp', null])
    expect(view({ showPhotos: false }).rows.map(row => row.photo)).toEqual([null, null])
  })
})

describe('gestures', () => {
  const thing = { x: 10, y: 10, w: 20, height: 10 }
  const move = (dx: number, dy: number, others: { x: number, y: number, w: number }[] = []) => moved({ thing, dx, dy, others, height: 141, reach: 1 })

  it('pulls to the page\'s middle and to other things, and shows where', () => {
    expect(move(29.6, 0)).toMatchObject({ x: 40, guides: { x: 50, y: null } })
    expect(move(0.5, 40.4, [{ x: 10, y: 50, w: 5 }])).toMatchObject({ x: 10, y: 50, guides: { x: 10, y: 50 } })
    expect(move(5, 5)).toMatchObject({ x: 15, y: 15, guides: { x: null, y: null } })
  })

  it('always leaves a part of a thing on the page', () => {
    expect(move(-500, -500)).toMatchObject({ x: -14, y: -7 })
    expect(move(500, 500)).toMatchObject({ x: 94, y: 139 })
  })

  it('scales around the middle, letters too, within the contract\'s range', () => {
    expect(scaled(text(), 10, 2)).toMatchObject({ x: -10, y: 15, w: 80, fontSize: 8 })
    const largest = scaled(text(), 10, 1000) as TextThing
    expect(largest.fontSize).toBeLessThanOrEqual(100)
    expect(largest.w).toBeLessThanOrEqual(400)
    const smallest = scaled(text(), 10, 0.0001) as TextThing
    expect(smallest.fontSize).toBeGreaterThanOrEqual(0.1)
    expect(scaled(box({ h: 20 }), 20, 0.5)).toMatchObject({ w: 50, h: 10 })
  })

  it('turns in whole degrees, pulled to every 45', () => {
    expect([turned(3), turned(47), turned(20.4), turned(190), turned(-181)]).toEqual([0, 45, 20, -170, 180])
  })
})

it('a new thing gets an id nothing else has', () => {
  expect(nextId([])).toBe('t1')
  expect(nextId([text({ id: 't2' })])).toBe('t3')
  expect(nextId([text({ id: 't1' }), text({ id: 't3' })])).toBe('t4')
})

describe('a branch\'s hours', () => {
  const day = (weekday: number, startMinute = 420, endMinute = 1200) => ({ weekday, startMinute, endMinute })
  it('says every day once, groups the days that are alike, and skips closed ones', () => {
    expect(hoursText([1, 2, 3, 4, 5, 6, 7].map(weekday => day(weekday)))).toBe('Every day, 7:00 AM to 8:00 PM')
    expect(hoursText([...[1, 2, 3, 4, 5].map(weekday => day(weekday)), day(6, 540), day(7, 540)])).toBe('Mon to Fri, 7:00 AM to 8:00 PM; Sat and Sun, 9:00 AM to 8:00 PM')
    expect(hoursText([day(1), day(3)])).toBe('Mon, 7:00 AM to 8:00 PM; Wed, 7:00 AM to 8:00 PM')
    expect(hoursText([])).toBe('')
  })
})
