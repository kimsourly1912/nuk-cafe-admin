import { describe, expect, it } from 'vitest'
import type { PublicMenu, PublicMenuItem, PublicMenuModifierGroup } from '#shared/contracts/public-menu'
import { addLine, adoptCarts, adoptNotes, canAddLine, cartKey, clipNote, editLine, hasAccountCart, joinLineNotes, lineKey, MAX_LINE_QUANTITY, parseLines, quantityOfItem, remainingQuantity, reorderLines, resolveCart, restoreLine, setLineQuantity, simpleLine } from '../utils/cart'
import { hasChoices, highlightParts, menuItems, menuSections, priceOf, searchMenu } from '../utils/menu'
import { menuLineView } from '../utils/order-line'
import { openingText, pausedText } from '../utils/opening'
import { chooseValue, chosenModifierIds, defaultSelection, groupRule, isValueOrderable, refreshSelection, selectionOf, selectionProblems, toggleModifier, unitPriceOf, variationOf } from '../utils/selection'

function item(id: string, overrides: Partial<PublicMenuItem> = {}): PublicMenuItem {
  return {
    id,
    name: id,
    description: '',
    imageUrl: null,
    image: null,
    optionSets: [],
    variations: [{ id: `${id}-v`, valueIds: [], label: '', priceMinor: 300, soldOut: false, regularPriceMinor: null, promotion: null }],
    soldOut: false,
    modifierGroups: [],
    promotion: null,
    ...overrides,
  }
}

const group = (id: string, minSelect: number, maxSelect: number | null, names: string[], defaults: string[] = []): PublicMenuModifierGroup => ({
  id,
  name: id,
  minSelect,
  maxSelect,
  modifiers: names.map((name, index) => ({ id: name, name, priceDeltaMinor: index * 50, isDefault: defaults.includes(name) })),
})

// Latte: Size (Small, Large) × Temperature (Hot, Iced); Large Iced sold out, Small Iced not sold.
const latte = item('latte', {
  name: 'Latte',
  optionSets: [
    { id: 'size', name: 'Size', values: [{ id: 's', name: 'Small' }, { id: 'l', name: 'Large' }] },
    { id: 'temp', name: 'Temperature', values: [{ id: 'hot', name: 'Hot' }, { id: 'iced', name: 'Iced' }] },
  ],
  variations: [
    { id: 's-hot', valueIds: ['s', 'hot'], label: 'Small, Hot', priceMinor: 400, soldOut: false, regularPriceMinor: null, promotion: null },
    { id: 'l-hot', valueIds: ['l', 'hot'], label: 'Large, Hot', priceMinor: 500, soldOut: false, regularPriceMinor: null, promotion: null },
    { id: 'l-iced', valueIds: ['l', 'iced'], label: 'Large, Iced', priceMinor: 550, soldOut: true, regularPriceMinor: null, promotion: null },
  ],
  modifierGroups: [group('Milk', 1, 1, ['Whole', 'Oat'], ['Whole']), group('Extras', 0, 2, ['Shot', 'Vanilla', 'Cream'])],
})

const menu: PublicMenu = {
  branch: { id: 'b', name: 'Main', address: null, phone: null, timezone: 'Asia/Phnom_Penh', openNow: true, closesInMinutes: 600, nextOpening: null, pausedUntil: null },
  currency: 'USD',
  at: '2026-09-29T00:00:00.000Z',
  promotions: [],
  categories: [
    { id: 'coffee', name: 'Coffee', description: '', items: [], categories: [
      { id: 'hot', name: 'Hot', description: '', categories: [], items: [latte, item('americano', { name: 'Americano' })] },
      { id: 'cold', name: 'Iced', description: '', categories: [], items: [item('cold-brew', { name: 'Cold brew', description: 'Slow steeped' })] },
    ] },
    { id: 'bakery', name: 'Bakery', description: 'Baked daily', categories: [], items: [item('croissant', { name: 'Croissant' })] },
  ],
}

describe('menu sections and search', () => {
  const sections = menuSections(menu)

  it('keeps main categories as sections with their sub-sections', () => {
    expect(sections.map(s => [s.name, s.subSections.map(x => x.name), s.items.length])).toEqual([
      ['Coffee', ['Hot', 'Iced'], 0],
      ['Bakery', [], 1],
    ])
    expect(menuItems(sections).map(i => i.id)).toEqual(['latte', 'americano', 'cold-brew', 'croissant'])
  })

  it('finds by name or description, accent- and case-insensitive, grouped by place', () => {
    expect(searchMenu(sections, 'LAT').map(g => [g.path, g.items.map(i => i.id)])).toEqual([['Coffee → Hot', ['latte']]])
    expect(searchMenu(sections, 'steeped')[0]!.path).toBe('Coffee → Iced')
    expect(searchMenu(sections, 'croiss')[0]!.path).toBe('Bakery')
    expect(searchMenu(sections, '  ')).toEqual([])
    expect(searchMenu(sections, '\u200B')).toEqual([])
    expect(searchMenu(sections, 'l\u200Bat\uFEFF')[0]!.items.map(i => i.id)).toEqual(['latte'])
    const cafe = menuSections({ ...menu, categories: [{ ...menu.categories[1]!, items: [item('c', { name: 'Café au lait' })] }] })
    expect(searchMenu(cafe, 'cafe au')).toHaveLength(1)
  })

  it('highlights every match, keeping the original text', () => {
    expect(highlightParts('Café latte', 'cafe')).toEqual([{ text: 'Café', match: true }, { text: ' latte', match: false }])
    expect(highlightParts('Latte latte', 'LAT').filter(p => p.match).map(p => p.text)).toEqual(['Lat', 'lat'])
    expect(highlightParts('Tea', '')).toEqual([{ text: 'Tea', match: false }])
  })

  it.each([
    ['កាហ្វេ Latte', 'Latte', 'Latte'],
    ['កាហ្វេ Latte', 'កាហ្វេ', 'កាហ្វេ'],
    ['កាហ្វេ Latte', 'កាហ្វេ l', 'កាហ្វេ L'],
    ['Cafe\u0301 latte', 'cafe', 'Cafe\u0301'],
    ['កា Latte', 'ក', 'កា'],
    ['☕ កាហ្វេ', 'tea', ''],
    // Khmer keyboards add a zero-width space between words (D338): in the name, in the search, or both.
    ['កាហ្វេ\u200Bទឹកដោះគោ Latte', 'កាហ្វេទឹក', 'កាហ្វេ\u200Bទឹក'],
    ['កាហ្វេទឹកដោះគោ', 'កាហ្វេ\u200Bទឹក', 'កាហ្វេទឹក'],
    ['\uFEFFកាហ្វេ\u200B Latte', 'latte', 'Latte'],
  ])('keeps the original name %s intact when highlighting %s', (name, query, expected) => {
    const parts = highlightParts(name, query)
    expect(parts.map(part => part.text).join('')).toBe(name)
    expect(parts.filter(part => part.match).map(part => part.text).join('')).toBe(expected)
  })

  it('prices from the cheapest orderable version, "from" only when prices differ', () => {
    expect(priceOf(latte)).toEqual({ minor: 400, from: true, regularMinor: null, promotion: null })
    expect(priceOf(item('tea'))).toEqual({ minor: 300, from: false, regularMinor: null, promotion: null })
    const allOut = item('x', { variations: [{ id: 'a', valueIds: [], label: '', priceMinor: 200, soldOut: true, regularPriceMinor: null, promotion: null }] })
    expect(priceOf(allOut)).toEqual({ minor: 200, from: false, regularMinor: null, promotion: null })
  })

  it('shows the cheapest valid required choices, independent of defaults and display order', () => {
    const milk = group('Milk', 1, 1, ['Oat', 'Soy'], ['Oat'])
    milk.modifiers[0]!.priceDeltaMinor = 75
    const drink = item('tea', { modifierGroups: [milk] })
    expect(priceOf(drink)).toMatchObject({ minor: 350, from: true })
    expect(unitPriceOf(drink, defaultSelection(drink))).toBe(375)
    expect(milk.modifiers.map(m => m.name)).toEqual(['Oat', 'Soy'])

    milk.minSelect = 0
    expect(priceOf(drink)).toMatchObject({ minor: 300, from: false })
    milk.minSelect = 1
    milk.modifiers[1]!.priceDeltaMinor = 0
    expect(priceOf(drink)).toMatchObject({ minor: 300, from: true })
  })

  it('adds each required selection once across groups and ignores optional extras', () => {
    const pair = group('Pair', 2, 2, ['A', 'B', 'C'])
    const both = group('Both', 2, 2, ['D', 'E'])
    const extra = group('Extra', 0, 1, ['F', 'G'], ['G'])
    const drink = item('tea', { modifierGroups: [pair, both, extra] })
    expect(priceOf(drink)).toMatchObject({ minor: 400, from: true })
    expect(unitPriceOf(drink, { values: [], modifiers: { Pair: ['A', 'B'], Both: ['D', 'E'] } })).toBe(400)
    expect(priceOf(item('tea', { modifierGroups: [both] }))).toMatchObject({ minor: 350, from: false })
  })

  it('keeps the offer and both prices together as sizes sell out', () => {
    const fixed = { id: 'fixed', name: 'Small saving', label: '$0.50 off' }
    const percent = { id: 'percent', name: 'Large saving', label: '10% off' }
    const milk = group('Milk', 1, 1, ['Soy'])
    milk.modifiers[0]!.priceDeltaMinor = 50
    const small = { ...latte.variations[0]!, priceMinor: 250, regularPriceMinor: 300, promotion: fixed }
    const large = { ...latte.variations[1]!, priceMinor: 900, regularPriceMinor: 1000, promotion: percent }
    const drink = item('tea', { variations: [small, large], modifierGroups: [milk], promotion: percent })
    expect(priceOf(drink)).toEqual({ minor: 300, regularMinor: 350, promotion: fixed, from: true })
    large.soldOut = true
    expect(priceOf(drink)).toEqual({ minor: 300, regularMinor: 350, promotion: fixed, from: false })
    large.soldOut = false
    small.soldOut = true
    expect(priceOf(drink)).toEqual({ minor: 950, regularMinor: 1050, promotion: percent, from: false })
    drink.variations = [latte.variations[0]!, large]
    expect(priceOf(drink)).toMatchObject({ minor: 450, regularMinor: null, promotion: null })
  })

  it('opens the detail for anything to choose: versions or add-on groups', () => {
    expect(hasChoices(latte)).toBe(true)
    expect(hasChoices(item('tea'))).toBe(false)
    expect(hasChoices(item('toast', { modifierGroups: [group('Jam', 0, 1, ['Berry'])] }))).toBe(true)
  })
})

describe('choices in the item detail', () => {
  it('starts from the first orderable version and the pre-selected add-ons', () => {
    const selection = defaultSelection(latte)
    expect(selection).toEqual({ values: ['s', 'hot'], modifiers: { Milk: ['Whole'], Extras: [] } })
    expect(variationOf(latte, selection)?.id).toBe('s-hot')
    expect(unitPriceOf(latte, selection)).toBe(400)
  })

  it('offers any value with stock and disables a value with no sellable version', () => {
    // Small Iced isn't in the grid and Large Iced is sold out.
    expect(isValueOrderable(latte, 1, 'iced')).toBe(false)
    expect(isValueOrderable(latte, 0, 'l')).toBe(true)
  })

  it('moves the other choice when a value doesn\'t go with it', () => {
    const allSizes = item('tea', {
      optionSets: [
        { id: 'size', name: 'Size', values: [{ id: 's', name: 'Small' }, { id: 'l', name: 'Large' }] },
        { id: 'temp', name: 'Temperature', values: [{ id: 'hot', name: 'Hot' }, { id: 'iced', name: 'Iced' }] },
      ],
      variations: [
        { id: 's-hot', valueIds: ['s', 'hot'], label: 'Small, Hot', priceMinor: 300, soldOut: false, regularPriceMinor: null, promotion: null },
        { id: 'l-iced', valueIds: ['l', 'iced'], label: 'Large, Iced', priceMinor: 450, soldOut: false, regularPriceMinor: null, promotion: null },
      ],
    })
    const small = defaultSelection(allSizes)
    expect(isValueOrderable(allSizes, 0, 'l')).toBe(true)
    expect(isValueOrderable(allSizes, 1, 'iced')).toBe(true)
    expect(chooseValue(allSizes, small, 0, 'l').values).toEqual(['l', 'iced'])
    expect(chooseValue(allSizes, small, 1, 'iced').values).toEqual(['l', 'iced'])
  })

  it('toggles add-ons within the group\'s limits, in menu order', () => {
    const milk = latte.modifierGroups[0]!
    const extras = latte.modifierGroups[1]!
    expect(toggleModifier(milk, ['Whole'], 'Oat')).toEqual(['Oat'])
    expect(toggleModifier(extras, ['Vanilla'], 'Shot')).toEqual(['Shot', 'Vanilla'])
    expect(toggleModifier(extras, ['Shot', 'Vanilla'], 'Cream')).toEqual(['Shot', 'Vanilla'])
    expect(toggleModifier(extras, ['Shot', 'Vanilla'], 'Shot')).toEqual(['Vanilla'])
  })

  it('names what\'s missing, and prices the version with its add-ons', () => {
    const selection = { values: ['l', 'hot'], modifiers: { Milk: [], Extras: ['Vanilla', 'Cream'] } }
    expect(selectionProblems(latte, selection)).toEqual([{ target: 'Milk', action: 'Choose Milk', message: 'Choose 1 more.' }])
    expect(unitPriceOf(latte, selection)).toBe(500 + 50 + 100)
    expect(chosenModifierIds(latte, { ...selection, modifiers: { Milk: ['Oat'], Extras: ['Cream', 'Shot'] } })).toEqual(['Oat', 'Shot', 'Cream'])
    expect(selectionProblems(latte, { values: ['l', 'iced'], modifiers: { Milk: ['Oat'] } })[0]!.target).toBe('version')
  })

  it('frees withdrawn choices and keeps surviving choices and size without applying new defaults', () => {
    const old = { values: ['l', 'hot'], modifiers: { Milk: ['Oat'], Extras: ['Shot', 'Gone'], Removed: ['Old'] } }
    const next = refreshSelection(latte, old)
    expect(next).toEqual({ values: old.values, modifiers: { Milk: ['Oat'], Extras: ['Shot'] } })
    expect(toggleModifier(latte.modifierGroups[1]!, next.modifiers.Extras!, 'Cream')).toEqual(['Shot', 'Cream'])
    expect(selectionProblems(latte, { ...old, modifiers: { Milk: ['Gone'] } })[0]?.target).toBe('Milk')
  })

  it('edits a line from its own choices; what the item no longer has must be chosen again (D343)', () => {
    expect(selectionOf(latte, { variationId: 'l-hot', modifierIds: ['Oat', 'Cream'] })).toEqual({ values: ['l', 'hot'], modifiers: { Milk: ['Oat'], Extras: ['Cream'] } })
    // The size sold out since: still shown as chosen, with the button asking for another.
    expect(selectionProblems(latte, selectionOf(latte, { variationId: 'l-iced', modifierIds: ['Whole'] })).map(p => p.target)).toEqual(['version'])
    expect(selectionProblems(latte, selectionOf(latte, { variationId: 'gone', modifierIds: ['Almond'] })).map(p => p.target)).toEqual(['version', 'Milk'])
  })

  it('describes each group\'s rule', () => {
    expect([group('a', 1, 1, ['x']), group('b', 1, 2, ['x']), group('c', 2, null, ['x']), group('d', 0, 3, ['x']), group('e', 0, null, ['x'])].map(groupRule))
      .toEqual(['Required · choose 1', 'Required · choose 1–2', 'Required · choose at least 2', 'Optional · up to 3', 'Optional'])
  })
})

describe('the order before checkout', () => {
  const tea = item('tea', { name: 'Tea' })
  const add = (itemId: string, variationId: string, modifierIds: string[], quantity = 1) => ({ itemId, variationId, modifierIds, quantity, name: itemId })

  it('blocks changed limits in detail and cart until the choices meet the current rules', () => {
    const selection = { values: ['s', 'hot'], modifiers: { Milk: ['Whole'], Extras: ['Shot', 'Cream'] } }
    const lines = addLine([], add('latte', 's-hot', chosenModifierIds(latte, selection), 2))
    for (const [min, max] of [[1, 1], [3, 3]] as const) {
      const changed = { ...latte, modifierGroups: [latte.modifierGroups[0]!, group('Extras', min, max, ['Shot', 'Vanilla', 'Cream'])] }
      const next = refreshSelection(changed, selection)
      expect(next).toEqual(selection)
      expect(selectionProblems(changed, next)[0]?.target).toBe('Extras')
      const cart = resolveCart(lines, [changed])
      expect(cart.lines[0]?.available).toBe(false)
      expect(cart.lines[0]?.addOnProblem).toContain('Extras')
      expect(cart.subtotalMinor).toBe(0)
      expect(cart.count).toBe(0)
    }
    expect(resolveCart(lines, [latte]).subtotalMinor).toBe(1000)
  })

  it('counts remaining units for the same choice, regardless of add-on order', () => {
    const latte = add('latte', 'l-hot', ['Shot', 'Oat'], 19)
    const lines = addLine([], latte)
    expect(remainingQuantity(lines, { ...latte, modifierIds: ['Oat', 'Shot'] })).toBe(1)
    expect(remainingQuantity(lines, { ...latte, note: 'Less ice' })).toBe(20)
    expect(remainingQuantity(lines, { ...latte, modifierIds: ['Oat'] })).toBe(20)
    expect(remainingQuantity(addLine(lines, { ...latte, quantity: 1 }), latte)).toBe(0)
  })

  it('an order from before the one note keeps its separate lines until it may change form (D345)', () => {
    const plain = add('tea', 'tea-v', [])
    const warm = { ...plain, note: 'Warm' }
    const lines = addLine(addLine(addLine([], plain), warm), { ...warm, note: ' Warm ' })
    expect(lines.map(l => l.quantity)).toEqual([1, 2])
    const [first, second] = lines.map(l => l.key)
    expect(first).not.toBe(second)
    expect(simpleLine(lines, 'tea-v')?.key).toBe(first)
    const left = parseLines(setLineQuantity(lines, first!, 0))
    expect(simpleLine(left, 'tea-v')).toBeUndefined()
    expect(left[0]?.key).toBe(second)
  })

  it('takes back a removed line where it was, with its note and key', () => {
    const choice = { itemId: 'tea', variationId: 'tea-v', modifierIds: [], quantity: 2, name: 'Tea' }
    const lines = addLine(addLine(addLine([], choice), { ...choice, note: 'Less ice' }), { ...choice, itemId: 'latte', variationId: 's-hot' })
    const noted = lines[1]!
    const without = setLineQuantity(lines, noted.key, 0)
    expect(restoreLine(without, noted, 1)).toEqual(lines)
    // Added again meanwhile: its units join that line instead of a second one.
    const again = addLine(without, { ...choice, note: 'Less ice', quantity: 1 })
    expect(restoreLine(again, noted, 1).map(l => l.quantity)).toEqual([2, 2, 3])
    // The order filled up meanwhile: nothing is pushed out.
    const full = Array.from({ length: 50 }, (_, i) => ({ ...choice, key: `k${i}`, variationId: `v${i}` }))
    expect(restoreLine(full, noted, 1)).toEqual(full)
  })

  it('respects the line limit when only instructions differ', () => {
    const plain = add('tea', 'tea-v', [])
    const lines = parseLines(Array.from({ length: 30 }, (_, i) => ({ ...plain, note: String(i) })))
    expect(new Set(lines.map(l => l.key)).size).toBe(30)
    expect(canAddLine(lines, plain)).toBe(false)
    expect(remainingQuantity(lines, plain)).toBe(0)
    expect(remainingQuantity(lines, { ...plain, note: '1' })).toBe(19)
    expect(addLine(lines, plain)).toEqual(lines)
    expect(canAddLine(lines, { ...plain, note: '1' })).toBe(true)
    expect(addLine(lines, { ...plain, note: '1' })[1]?.quantity).toBe(2)
  })

  it('merges the same choice into one line and caps quantities', () => {
    let lines = addLine([], add('latte', 'l-hot', ['Oat', 'Shot']))
    lines = addLine(lines, add('latte', 'l-hot', ['Shot', 'Oat'], 2))
    lines = addLine(lines, add('latte', 's-hot', ['Whole']))
    expect(lines.map(l => [l.key, l.quantity])).toEqual([[lineKey('l-hot', ['Oat', 'Shot']), 3], [lineKey('s-hot', ['Whole']), 1]])
    expect(quantityOfItem(lines, 'latte')).toBe(4)
    lines = setLineQuantity(lines, lines[0]!.key, 500)
    expect(lines[0]!.quantity).toBe(MAX_LINE_QUANTITY)
    expect(setLineQuantity(lines, lines[0]!.key, 0).map(l => l.variationId)).toEqual(['s-hot'])
  })

  it('reads lines against the current menu: names, prices, and what\'s no longer available', () => {
    const lines = [
      ...addLine([], add('latte', 's-hot', ['Oat', 'Vanilla'], 2)),
      ...addLine([], add('latte', 'l-iced', ['Whole'])),
      ...addLine([], add('gone', 'gone-v', [])),
      ...addLine([], add('tea', 'tea-v', [], 3)),
    ]
    const cart = resolveCart(lines, [latte, tea])
    expect(cart.lines.map(l => [l.name, l.detail, l.unitPriceMinor, l.available])).toEqual([
      ['Latte', 'Small, Hot · Oat, Vanilla', 400 + 50 + 50, true],
      ['Latte', 'Large, Iced · Whole', 550, false],
      ['gone', '', 0, false],
      ['Tea', '', 300, true],
    ])
    expect(cart.count).toBe(5)
    expect(cart.subtotalMinor).toBe(2 * 500 + 3 * 300)
  })

  it('drops malformed stored lines instead of trusting them', () => {
    const stored = [
      { itemId: 'tea', variationId: 'tea-v', modifierIds: [], quantity: 2, name: 'Tea' },
      { itemId: 'tea', variationId: 'tea-v', modifierIds: 'x', quantity: 2, name: 'Tea' },
      { itemId: 'tea', variationId: 'tea-v', modifierIds: [], quantity: -1, name: 'Tea' },
      null,
    ]
    expect(parseLines(stored).map(l => [l.itemId, l.quantity])).toEqual([['tea', 2]])
    expect(parseLines('nope')).toEqual([])
  })
})

describe('editing a line (D343)', () => {
  const line = (variationId: string, modifierIds: string[], quantity: number, note: string | null = null) =>
    ({ key: lineKey(variationId, modifierIds), itemId: 'latte', variationId, modifierIds, quantity, name: 'Latte', note })
  const change = (variationId: string, modifierIds: string[], quantity: number) => ({ variationId, modifierIds, quantity, name: 'Latte' })
  const lines = [line('s-hot', ['Whole'], 1), line('l-hot', ['Oat'], 2, 'Less ice'), line('tea', [], 3)]

  it('keeps the note and the place, with a key of its new choices', () => {
    const next = editLine(lines, lines[1]!.key, change('s-hot', ['Oat'], 4))
    expect(next).toEqual([lines[0], { ...lines[1], variationId: 's-hot', modifierIds: ['Oat'], quantity: 4, key: lineKey('s-hot', ['Oat']) }, lines[2]])
  })

  it('the same choices change only the quantity', () => {
    expect(editLine(lines, lines[1]!.key, change('l-hot', ['Oat'], 5))).toEqual([lines[0], { ...lines[1], quantity: 5 }, lines[2]])
  })

  it('joins the line it becomes equal to, in its own place', () => {
    const next = editLine(lines, lines[0]!.key, change('tea', [], 2))
    expect(next.map(l => [l.variationId, l.quantity])).toEqual([['tea', 5], ['l-hot', 2]])
    expect(new Set(next.map(l => l.key)).size).toBe(next.length)
  })

  it('a different note keeps two lines apart, each with its own key', () => {
    const next = editLine(lines, lines[1]!.key, change('s-hot', ['Whole'], 1))
    expect(next.map(l => [l.variationId, l.note])).toEqual([['s-hot', null], ['s-hot', 'Less ice'], ['tea', null]])
    expect(new Set(next.map(l => l.key)).size).toBe(3)
  })

  it('never joins past the limit of one line, and a full order can still change its lines', () => {
    const many = [line('tea', [], MAX_LINE_QUANTITY - 1), line('s-hot', ['Whole'], 2)]
    expect(editLine(many, many[1]!.key, change('tea', [], 2))).toBe(many)
    expect(editLine(many, many[1]!.key, change('tea', [], 1)).map(l => l.quantity)).toEqual([MAX_LINE_QUANTITY])
    const full = Array.from({ length: 30 }, (_, n) => line(`v${n}`, [], 1))
    expect(editLine(full, full[7]!.key, change('new', [], 2))[7]).toMatchObject({ variationId: 'new', quantity: 2 })
  })

  it('a line removed meanwhile changes nothing', () => {
    expect(editLine(lines, 'gone', change('tea', [], 1))).toBe(lines)
  })
})

describe('opening text', () => {
  const closed = (inDays: number, weekday = 5) => openingText({ openNow: false, nextOpening: { inDays, weekday, startMinute: 420 } })

  it('says when it opens: today, tomorrow, a weekday, or next week', () => {
    expect(closed(0)).toBe('Opens today at 7:00 AM')
    expect(closed(1)).toBe('Opens tomorrow at 7:00 AM')
    expect(closed(3)).toBe('Opens Friday at 7:00 AM')
    expect(closed(7, 1)).toBe('Opens next Monday at 7:00 AM')
    expect(openingText({ openNow: true, nextOpening: null })).toBeUndefined()
    expect(openingText({ openNow: false, nextOpening: null })).toBeUndefined()
  })

  it('says when a paused branch takes orders again, on its own clock (D199)', () => {
    // 08:30 UTC is 3:30 PM in Phnom Penh.
    expect(pausedText({ openNow: true, pausedUntil: '2026-09-29T08:30:00.000Z', timezone: 'Asia/Phnom_Penh' })).toBe('Back at 3:30 PM')
    expect(pausedText({
      openNow: true, pausedUntil: '2026-09-29T12:00:00.000Z', timezone: 'Asia/Phnom_Penh',
      pausedThroughCutoff: true, nextOpening: { inDays: 1, weekday: 3, startMinute: 480 },
    })).toBe('Online orders are closed. Opens tomorrow at 8:00 AM.')
    expect(pausedText({ openNow: true, pausedUntil: null, timezone: 'Asia/Phnom_Penh' })).toBeUndefined()
    expect(pausedText({ openNow: false, pausedUntil: '2026-09-29T08:30:00.000Z', timezone: 'Asia/Phnom_Penh' })).toBeUndefined()
  })
})

describe('Order again (step 6.5b, D114)', () => {
  const past = (itemId: string, variationId: string, modifierIds: string[] = [], name = itemId) =>
    ({ itemId, variationId, modifierIds, quantity: 2, name })

  it('keeps the lines still on the menu as they were, without notes (D345), add-ons in menu order', () => {
    const result = reorderLines([past('latte', 's-hot', ['Shot', 'Oat'])], [latte])
    expect(result).toEqual({
      lines: [{ itemId: 'latte', variationId: 's-hot', modifierIds: ['Oat', 'Shot'], quantity: 2, name: 'Latte' }],
      skipped: [],
      needsAddOnChoices: [],
    })
  })

  it('leaves lines with changed add-on limits out of the cart', () => {
    const tea = item('tea', { name: 'Tea', modifierGroups: [group('Milk', 1, 1, ['Whole', 'Oat'], ['Whole'])] })
    const coffee = item('coffee', { name: 'Coffee', modifierGroups: [group('Extras', 0, 1, ['Shot', 'Vanilla'])] })
    const bread = item('bread', { name: 'Bread' })
    const result = reorderLines([
      past('tea', 'tea-v', [], 'Tea'),
      past('coffee', 'coffee-v', ['Shot', 'Vanilla'], 'Coffee'),
      past('bread', 'bread-v'),
    ], [tea, coffee, bread])
    expect(result.needsAddOnChoices).toEqual(['Tea', 'Coffee'])
    expect(result.skipped).toEqual([])
    expect(result.lines.map(line => line.itemId)).toEqual(['bread'])
  })

  it('skips an item gone from the menu, a version gone or sold out, and a line with an add-on no longer offered', () => {
    const result = reorderLines([
      past('bread', 'bread-v', [], 'Banana Bread'),
      past('latte', 'gone', [], 'Latte'),
      past('latte', 'l-iced', [], 'Latte'),
      past('latte', 'l-hot', ['Caramel'], 'Latte'),
      past('latte', 'l-hot', ['Whole']),
    ], [latte])
    expect(result.skipped).toEqual(['Banana Bread', 'Latte'])
    expect(result.lines.map(l => [l.variationId, l.modifierIds])).toEqual([['l-hot', ['Whole']]])
  })
})

describe('the order\'s one note (D345)', () => {
  const line = (variationId: string, quantity: number, note: string | null = null, name = 'Latte') =>
    ({ key: `${variationId}-${note}`, itemId: 'latte', variationId, modifierIds: [], quantity, name, note })

  it('moves the lines\' notes into it, and joins lines that differed only by theirs', () => {
    const before = [line('s', 1), line('s', 2, 'less ice'), line('l', 1, 'extra hot', 'Mocha')]
    const { lines, note } = joinLineNotes(before, '')
    expect(lines.map(l => [l.variationId, l.quantity, l.note])).toEqual([['s', 3, null], ['l', 1, null]])
    expect(note).toBe('Latte: less ice\nMocha: extra hot')
    // Doing it again, as a second tab would, changes nothing.
    expect(joinLineNotes(lines, note)).toEqual({ lines, note })
  })

  it('keeps a note already there, once, and never loses a unit to the limit of one line', () => {
    expect(joinLineNotes([line('s', 1, 'less ice')], 'Latte: less ice').note).toBe('Latte: less ice')
    expect(joinLineNotes([line('s', 1, 'less ice')], 'By the door').note).toBe('By the door\nLatte: less ice')
    const { lines } = joinLineNotes([line('s', MAX_LINE_QUANTITY - 1, 'a'), line('s', 2, 'b')], '')
    expect(lines.map(l => l.quantity)).toEqual([MAX_LINE_QUANTITY - 1, 2])
  })

  it('is cut at 200 characters, never inside an emoji; Khmer and line breaks stay', () => {
    expect(joinLineNotes(Array.from({ length: 5 }, (_, i) => line(`v${i}`, 1, `${i}`.repeat(100))), '').note).toHaveLength(200)
    expect(clipNote(`${'x'.repeat(199)}🧊`)).toBe('x'.repeat(199))
    expect(clipNote('ទឹកកកតិច\nno sugar')).toBe('ទឹកកកតិច\nno sugar')
  })

  it('a visitor\'s joins the one their account left here', () => {
    expect(adoptNotes({ 'b1': 'less ice', 'u1/b1': 'no sugar', 'u2/b1': 'hot' }, 'u1')).toEqual({ 'u1/b1': 'no sugar\nless ice', 'u2/b1': 'hot' })
    const none = { 'u1/b1': 'no sugar' }
    expect(adoptNotes(none, 'u1')).toBe(none)
  })
})

describe('a line as Your order and the side card show it (D345)', () => {
  const resolved = (over: Partial<PublicMenuItem> = {}, modifierIds: string[] = []) => {
    const cake = item('cake', { name: 'Cake', ...over })
    return menuLineView(resolveCart([{ key: 'k', itemId: 'cake', variationId: 'cake-v', modifierIds, quantity: 1, name: 'Cake' }], [cake]).lines[0]!)
  }
  it('offers Edit only when there is something to choose', () => {
    expect(resolved().canEdit).toBe(false)
    expect(resolved({ modifierGroups: [group('Extras', 0, 2, ['Shot'])] }).canEdit).toBe(true)
  })
})

describe('whose cart it is (D334)', () => {
  const lineOf = (name: string, quantity = 1, note?: string) => ({ key: name, itemId: name, variationId: 'v', modifierIds: [], quantity, name, ...(note ? { note } : {}) })

  it('keeps an account\'s orders apart from a visitor\'s and from another account\'s', () => {
    expect(cartKey('riverside', null)).toBe('riverside')
    expect(new Set([cartKey('riverside', null), cartKey('riverside', 'a'), cartKey('riverside', 'b')]).size).toBe(3)
  })

  it('a visitor who signs in takes their orders along, once; other accounts\' stay theirs', () => {
    const other = [lineOf('tea')]
    const adopted = adoptCarts({ 'riverside': [lineOf('latte')], 'market': [lineOf('mocha')], 'b/riverside': other }, 'a')
    expect(adopted).toEqual({ 'a/riverside': [lineOf('latte')], 'a/market': [lineOf('mocha')], 'b/riverside': other })
    expect(adoptCarts(adopted, 'a')).toBe(adopted)
    expect(adoptCarts(adopted, 'b')).toBe(adopted)
  })

  it('adds the visitor\'s lines to the ones the account left here', () => {
    const adopted = adoptCarts({ 'a/riverside': [lineOf('latte', 2)], 'riverside': [lineOf('latte'), lineOf('tea', 1, 'Hot')] }, 'a')
    expect(Object.keys(adopted)).toEqual(['a/riverside'])
    expect(adopted['a/riverside']!.map(l => [l.itemId, l.quantity, l.note])).toEqual([['latte', 3, undefined], ['tea', 1, 'Hot']])
  })

  it('knows when an account\'s order waits at a branch', () => {
    const carts = { 'a/riverside': [lineOf('latte')], 'a/market': [], 'airport': [lineOf('tea')] }
    expect(['riverside', 'market', 'airport'].map(id => hasAccountCart(carts, id))).toEqual([true, false, false])
  })
})
