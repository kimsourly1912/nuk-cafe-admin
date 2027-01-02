import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import type { MockHandler } from './support/mock-api'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { menuCategoryOf, mockApi, setupE2e } from './support/mock-api'

// The UI foundations of D77/D78: compact touch targets configured once in app.config.ts, the
// light-mode primary shade, and the shared bottom action bar. Checked on the Categories page.
await setupE2e()

const DRINKS = menuCategoryOf('cat-1', 'Drinks', { sortOrder: 1, childCount: 1 })
const COFFEE = menuCategoryOf('cat-11', 'Coffee', { sortOrder: 1, parentId: 'cat-1' })
/** Enough categories that the list scrolls on a phone. */
const MANY = Array.from({ length: 14 }, (_, i) => menuCategoryOf(`cat-${i + 20}`, `Category ${i + 1}`, { sortOrder: i + 2 }))

const handlers: Record<string, MockHandler> = {
  'GET /admin/menu/categories': () => [DRINKS, COFFEE, ...MANY],
  'GET /admin/menu/availability-rules': () => [],
}

async function open(width: number, height = 812, colorScheme: 'light' | 'dark' = 'light') {
  const page = await createPage()
  // The app ignores the system setting (D96): dark is the person's choice, kept in this browser.
  if (colorScheme === 'dark') await page.addInitScript(() => localStorage.setItem('nuxt-color-mode', 'dark'))
  await page.setViewportSize({ width, height })
  await mockApi(page, handlers)
  await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
  await page.getByRole('listitem', { name: 'Coffee', exact: true }).waitFor()
  return page
}

/**
 * Every visible Nuxt UI control (its `data-slot` root: buttons, fields, tabs) smaller than WCAG 2.2
 * AA's 24×24px (2.5.8) in either dimension: `[what, width, height]`. Plain elements a page draws
 * itself are its own step of the migration (docs/plans/ui-standardization.md).
 */
function smallTargets(page: Page) {
  return page.evaluate(() => {
    const controls = document.querySelectorAll<HTMLElement>('[data-slot="base"]:is(button, input, a):not([role=checkbox]):not([role=switch]):not([role=radio]), [data-slot="trigger"][role=tab]')
    return [...controls]
      .filter(el => el.offsetParent !== null && !el.closest('[aria-hidden="true"]'))
      .map((el) => {
        const box = el.getBoundingClientRect()
        const tooSmall = box.height < 24 || box.width < 24
        return tooSmall ? [el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName, Math.round(box.width), Math.round(box.height)] : null
      })
      .filter(Boolean)
  })
}

/** A CSS color as sRGB 0–255, as the browser paints it (Tailwind's colors are oklch). */
function painted(page: Page, color: string, over = 'white') {
  return page.evaluate(([color, over]) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')!
    context.fillStyle = over
    context.fillRect(0, 0, 1, 1)
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, [color, over] as const)
}

function contrast(a: number[], b: number[]) {
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

const cssVar = (page: Page, name: string) => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

describe('touch targets', () => {
  it('keeps every button, tab and field at 24×24px or more on a phone (WCAG 2.2 AA)', async () => {
    const page = await open(375)
    expect(await smallTargets(page)).toEqual([])
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Select Drinks' }).waitFor()
    expect(await smallTargets(page)).toEqual([])
  })

  it('uses Nuxt UI\'s own sizes at every width: a phone\'s buttons are no bigger (D81)', async () => {
    const height = async (width: number) => {
      const page = await open(width)
      return (await page.getByRole('button', { name: 'Select', exact: true }).boundingBox())!.height
    }
    const [phone, desktop] = [await height(375), await height(1024)]
    expect(phone).toBe(desktop)
    expect(phone).toBeLessThan(40)
  })

  it('gives a checkbox a 44px hit area on a phone without making it bigger', async () => {
    const page = await open(375)
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    const checkbox = page.getByRole('checkbox', { name: 'Select Coffee' })
    const box = (await checkbox.boundingBox())!
    expect(Math.round(box.width)).toBe(16)
    // 12px outside the visible box still hits it
    await page.mouse.click(box.x + box.width / 2, box.y + box.height + 12)
    await expect.poll(() => checkbox.getAttribute('aria-checked')).toBe('true')
  })
})

describe('primary color', () => {
  it('uses the 800 shade in light mode: AA contrast as text, on its own tint and behind white text', async () => {
    const page = await open(1024)
    expect(await cssVar(page, '--ui-primary')).toBe(await cssVar(page, '--ui-color-primary-800'))
    const primary = await painted(page, await cssVar(page, '--ui-primary'))
    const white = [255, 255, 255]
    expect(contrast(primary, white)).toBeGreaterThanOrEqual(4.5)
    // Primary text on its own tint (`text-primary` on `bg-primary/10`)
    const tint = await painted(page, `color-mix(in oklab, ${await cssVar(page, '--ui-primary')} 10%, transparent)`)
    expect(contrast(primary, tint)).toBeGreaterThanOrEqual(4.5)
    // A solid primary button's own label on its own background
    const add = page.getByRole('button', { name: 'New category' }).first()
    const [label, background] = await add.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.color, style.backgroundColor]
    })
    expect(contrast(await painted(page, label!), await painted(page, background!))).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps Nuxt UI\'s 400 shade in dark mode', async () => {
    const page = await open(1024, 812, 'dark')
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true)
    expect(await cssVar(page, '--ui-primary')).toBe(await cssVar(page, '--ui-color-primary-400'))
    const add = page.getByRole('button', { name: 'New category' }).first()
    const [label, background, body] = await add.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.color, style.backgroundColor, getComputedStyle(document.body).backgroundColor]
    })
    const primary = await painted(page, await cssVar(page, '--ui-primary'), body!)
    expect(contrast(primary, await painted(page, body!))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(await painted(page, label!), await painted(page, background!))).toBeGreaterThanOrEqual(4.5)
  })
})

/** The status colors (D80): the light-mode shade each uses, the lightest that passes AA. */
const STATUS_SHADES = { warning: 800, success: 800, error: 700, info: 700 } as const

describe('status colors', () => {
  for (const [color, shade] of Object.entries(STATUS_SHADES)) {
    it(`${color} uses the ${shade} shade in light mode: AA as text on white, on its own tint and on that tint over a soft panel`, async () => {
      const page = await open(1024)
      expect(await cssVar(page, `--ui-${color}`)).toBe(await cssVar(page, `--ui-color-${color}-${shade}`))
      const value = await cssVar(page, `--ui-${color}`)
      const text = await painted(page, value)
      // Also the white label of a solid badge or button on it
      expect(contrast(text, [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
      // `text-<color>` on `bg-<color>/10` (subtle badges, alerts)
      expect(contrast(text, await painted(page, `color-mix(in oklab, ${value} 10%, transparent)`))).toBeGreaterThanOrEqual(4.5)
      // The same badge on a soft panel (`bg-elevated/50`)
      const panel = `rgb(${(await painted(page, `color-mix(in oklab, ${await cssVar(page, '--ui-bg-elevated')} 50%, transparent)`)).join(' ')})`
      expect(contrast(text, await painted(page, `color-mix(in oklab, ${value} 10%, transparent)`, panel)), 'on its tint over bg-elevated/50').toBeGreaterThanOrEqual(4.5)
    })
  }

  it('keeps Nuxt UI\'s 400 shades in dark mode, readable on the dark background and on their tint', async () => {
    const page = await open(1024, 812, 'dark')
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true)
    const body = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    for (const color of Object.keys(STATUS_SHADES)) {
      expect(await cssVar(page, `--ui-${color}`)).toBe(await cssVar(page, `--ui-color-${color}-400`))
      const value = await cssVar(page, `--ui-${color}`)
      const text = await painted(page, value, body)
      expect(contrast(text, await painted(page, body)), `${color} on the background`).toBeGreaterThanOrEqual(4.5)
      const tint = await painted(page, `color-mix(in oklab, ${value} 10%, transparent)`, body)
      expect(contrast(text, tint), `${color} on its tint`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('bottom action bar', () => {
  it('pins to the bottom of a phone and makes room: the last row scrolls clear of it', async () => {
    const page = await open(375, 667)
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Select Drinks' }).click()
    const bar = page.getByRole('toolbar', { name: 'Bulk actions' })
    await bar.getByText('1 selected').waitFor()
    const barBox = (await bar.boundingBox())!
    expect(Math.round(barBox.y + barBox.height)).toBe(667)

    const last = page.getByRole('listitem', { name: 'Category 14', exact: true })
    await last.scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      const body = document.querySelector('[role="toolbar"][aria-label="Bulk actions"]')!.closest('[data-slot="body"]') ?? document.scrollingElement!
      body.scrollTop = body.scrollHeight
    })
    await expect.poll(async () => {
      const box = (await last.boundingBox())!
      return box.y + box.height <= barBox.y
    }).toBe(true)

    // Past 640px the body's own padding is another one: the room follows (D347).
    const room = () => bar.evaluate((element) => {
      for (let node = element.parentElement; node; node = node.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return Math.round(Number.parseFloat(getComputedStyle(node).paddingBottom) - element.getBoundingClientRect().height)
      }
    })
    // Close to it, so the bar's own height stays.
    await page.setViewportSize({ width: 630, height: 667 })
    await expect.poll(room).toBe(16)
    await page.setViewportSize({ width: 650, height: 667 })
    await expect.poll(room).toBe(24)
  })

  it('is pinned under the tree from lg: last in the body, sticky to the panel\'s bottom', async () => {
    const page = await open(1280)
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    const bar = page.getByRole('toolbar', { name: 'Bulk actions' })
    await bar.waitFor()
    expect(await bar.evaluate(el => getComputedStyle(el).position)).toBe('sticky')
    const tree = (await page.getByRole('list', { name: 'Categories', exact: true }).boundingBox())!
    expect((await bar.boundingBox())!.y).toBeGreaterThan(tree.y)
  })
})

/**
 * The customer's screens (D343): one size and one markup at every width. On the built server and its
 * seeded cafe; the account is new, so no other file's orders are touched.
 */
describe('the customer screens', () => {
  const seed = inject('shopSeed')
  const origin = new URL(url('/')).origin

  const send = (path: string, cookie: string, body: unknown) =>
    fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID(), ...clientHeaders() }, body: JSON.stringify(body) })

  async function readMenu() {
    const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
    return menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)])
  }

  /** A new account with an unpaid order of one Banana Bread, and the same in its next order. */
  async function customer() {
    const signUp = await send('/api/auth/sign-up/email', '', { email: `sizes-${crypto.randomUUID()}@example.com`, password: 'a-sizes-password-to-keep-7', name: 'Size Person' })
    expect(signUp.status).toBe(200)
    const cookie = signUp.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
    const bread = (await readMenu()).find(item => item.name === 'Banana Bread')!
    const line = { itemId: bread.id, variationId: bread.variations[0]!.id, quantity: 1 }
    const quote = await (await send('/api/c/nuk/public/checkout/quote', cookie, { branchId: seed.openBranchId, lines: [line] })).json() as CheckoutQuote
    const placed = await send('/api/c/nuk/shop/orders', cookie, { branchId: seed.openBranchId, lines: [line], expectedTotalMinor: quote.totalMinor })
    expect(placed.status).toBe(201)
    return { cookie, order: await placed.json() as Order }
  }

  /** Every visible button and field of the page by its name, and how high it is. */
  const heights = (page: Page) => page.evaluate(() => {
    const controls = [...document.querySelectorAll<HTMLElement>('[data-slot="base"]:is(button, input, textarea, a)')].filter(control => control.checkVisibility() && !control.closest('nav[aria-label="Cafe"]'))
    return Object.fromEntries(controls.map(control => [
      control.getAttribute('aria-label') ?? control.getAttribute('placeholder') ?? control.textContent!.replace(/\s+/g, ' ').trim(),
      Math.round(control.getBoundingClientRect().height),
    ]))
  })

  it('a button or field is as high at 390 as at 1440 px on the menu, Your order, an order, Your orders and Account (D81)', { timeout: 90_000 }, async () => {
    const { cookie, order } = await customer()
    const page = await createPage()
    await asNewVisitor(page)
    await page.context().addCookies(cookie.split('; ').map((pair) => {
      const at = pair.indexOf('=')
      return { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin }
    }))
    const screens = [
      { path: '/c/nuk', ready: page.getByRole('button', { name: 'Customize Latte' }).filter({ visible: true }).first(), shared: 'Customize Latte' },
      { path: `/c/nuk/orders/${order.id}`, ready: page.getByRole('button', { name: 'Cancel order' }), shared: 'Cancel order' },
      { path: '/c/nuk/orders', ready: page.getByRole('link', { name: /^Order \d{3}/ }).first(), shared: undefined },
      { path: '/c/nuk/account', ready: page.getByRole('button', { name: 'Resend email' }).filter({ visible: true }).first(), shared: 'Resend email' },
    ]
    for (const { path, ready, shared } of screens) {
      const at: Record<number, Record<string, number>> = {}
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(url(path), { waitUntil: 'hydration' })
        await ready.waitFor()
        at[width] = await heights(page)
      }
      const both = Object.keys(at[390]!).filter(name => name in at[1440]!)
      if (shared) expect(both, path).toContain(shared)
      expect(Object.fromEntries(both.map(name => [name, at[390]![name]])), path).toEqual(Object.fromEntries(both.map(name => [name, at[1440]![name]])))
    }
    await page.close()
  })

  it('a field is 16px on a phone, so an iPhone doesn\'t zoom into it, and as high as on a desktop', async () => {
    const field: Record<number, { height: number, font: string }> = {}
    const line = (await readMenu()).find(item => item.name === 'Banana Bread')!
    const page = await createPage()
    await asNewVisitor(page)
    await page.addInitScript(([branch, stored]) => localStorage.setItem('nuk-cafe:cart', JSON.stringify({ [branch]: [stored] })), [seed.openBranchId, { itemId: line.id, variationId: line.variations[0]!.id, modifierIds: [], quantity: 1, name: line.name }] as const)
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
      const note = page.getByRole('textbox', { name: 'Note for the cafe' })
      await note.waitFor()
      field[width] = await note.evaluate(input => ({ height: Math.round(input.getBoundingClientRect().height), font: getComputedStyle(input).fontSize }))
    }
    expect(field[390]!.font).toBe('16px')
    expect(field[390]!.height).toBe(field[1440]!.height)
    await page.close()
  })

  it('each menu item is in the page\'s HTML once: one name, one price, at most one button to add it', async () => {
    const html = await (await fetch(url('/c/nuk'), { headers: clientHeaders() })).text()
    const page = await createPage()
    const cards = await page.evaluate((text) => {
      const parsed = new DOMParser().parseFromString(text, 'text/html')
      return [...parsed.querySelectorAll('main article')].map(card => ({
        name: card.querySelector('h3')!.textContent!.trim(),
        names: card.querySelectorAll('h3').length,
        adds: [...card.querySelectorAll('button')].filter(button => /^(Add|Customize|Sold out)/.test(button.getAttribute('aria-label') ?? button.textContent!.trim())).length,
      }))
    }, html)
    expect(cards.length).toBeGreaterThan(20)
    expect(cards.filter(card => card.names !== 1 || card.adds > 1)).toEqual([])
    expect(cards.length).toBe(new Set(cards.map(card => card.name)).size)
    await page.close()
  })
})
