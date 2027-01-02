import type { Page } from 'playwright-core'
import type { NuxtPage } from '@nuxt/test-utils/e2e'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { Order } from '#shared/contracts/orders'
import { asNewVisitor } from './support/client-address'
import { allowBrowserProblems } from './support/browser-problems'
import { setupE2e } from './support/mock-api'

// The customer's motion and empty screens (D345, docs/reference/ui.md §11): what moves, how far and
// how long, that nothing waits for it, and that less motion leaves only fades.
await setupE2e()
const seed = inject('shopSeed')

interface Played { on: string, from: Record<string, string>, to: Record<string, string>, ms: number }

/** A visitor's page that keeps what `element.animate` played and the notes that sounded. */
async function visitor(options: { width?: number, calm?: boolean } = {}) {
  const width = options.width ?? 390
  const page = await createPage(undefined, { viewport: { width, height: width < 640 ? 844 : 900 }, reducedMotion: options.calm ? 'reduce' : 'no-preference' })
  await asNewVisitor(page)
  await page.addInitScript(() => {
    const played: unknown[] = []
    const notes: number[] = []
    Object.assign(window, { played, notes })
    const { animate } = Element.prototype
    Element.prototype.animate = function (frames, options) {
      const list = frames as Record<string, string>[]
      played.push({ on: this.className && typeof this.className === 'string' ? `${this.tagName.toLowerCase()}.${this.className}` : this.tagName.toLowerCase(), from: list[0], to: list.at(-1), ms: typeof options === 'number' ? options : options?.duration })
      return animate.call(this, frames, options)
    }
    const { start } = OscillatorNode.prototype
    OscillatorNode.prototype.start = function (when) {
      notes.push(this.frequency.value)
      return start.call(this, when)
    }
  })
  return page
}
const played = (page: Page) => page.evaluate(() => (window as unknown as { played: Played[] }).played)
const forget = (page: Page) => page.evaluate(() => void ((window as unknown as { played: Played[] }).played.length = 0))
const slides = async (page: Page) => (await played(page)).filter(one => one.on.startsWith('main'))
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).filter({ visible: true }).first()
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Cafe' }).getByRole('link', { name })

async function placeOne(page: NuxtPage, item = 'Banana Bread'): Promise<Order> {
  await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
  await button(page, `Add ${item} to order`).click()
  await page.getByRole('link', { name: /^(View order|Go to checkout)/ }).filter({ visible: true }).click()
  await button(page, 'Place order').waitFor()
  await forget(page)
  const answer = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/c/nuk/shop/orders')
  await button(page, 'Place order').click()
  const order = await (await answer).json() as Order
  await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
  return order
}

describe('changing screen', () => {
  it('slides only the content: from the right going forward, from the left going back, the browser\'s Back too; never on the first load', async () => {
    const page = await visitor()
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await tab(page, 'Orders').waitFor()
    expect(await slides(page)).toEqual([])

    const steps = [
      { go: () => tab(page, 'Orders').click(), path: '/c/nuk/orders', shift: 24 },
      { go: () => tab(page, 'Account').click(), path: '/c/nuk/account', shift: 24 },
      { go: () => tab(page, 'Menu').click(), path: '/c/nuk', shift: -24 },
      { go: () => tab(page, 'Account').click(), path: '/c/nuk/account', shift: 24 },
      { go: () => page.goBack(), path: '/c/nuk', shift: -24 },
    ]
    for (const { go, path, shift } of steps) {
      await forget(page)
      await go()
      await page.waitForURL(u => u.pathname === path)
      await expect.poll(async () => (await slides(page)).length, { message: path }).toBe(1)
      const [slide] = await slides(page)
      expect(slide).toMatchObject({ from: { opacity: 0, transform: `translateX(${shift}px)` }, to: { opacity: 1, transform: 'none' }, ms: 260 })
      // The bar is outside what moves.
      expect(await page.evaluate(() => Boolean(document.querySelector('main')!.contains(document.querySelector('nav[aria-label="Cafe"]'))))).toBe(false)
    }
    await page.close()
  })

  it('is in place from the first frame: the new screen is never seen at rest before it slides', async () => {
    const page = await visitor()
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    await tab(page, 'Account').waitFor()
    const frames = await page.evaluate(async () => {
      const seen: { title: string, opacity: number }[] = []
      const link = [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Cafe"] a')].find(a => a.textContent!.includes('Account'))!
      link.click()
      for (const start = performance.now(); performance.now() - start < 900;) {
        // After the page's own work of this frame: what is painted.
        await new Promise<void>(resolve => requestAnimationFrame(() => {
          const channel = new MessageChannel()
          const main = document.querySelector('main')
          const title = document.querySelector('h1')?.textContent?.trim() ?? ''
          const opacity = main ? Number(getComputedStyle(main).opacity) : 1
          channel.port1.onmessage = () => resolve()
          seen.push({ title, opacity })
          channel.port2.postMessage(null)
        }))
      }
      return seen
    })
    const first = frames.findIndex(frame => frame.title === 'Account')
    expect(first).toBeGreaterThan(-1)
    expect(frames[first]!.opacity, JSON.stringify(frames.slice(first, first + 6))).toBeLessThan(0.9)
    expect(frames.at(-1)!.opacity).toBe(1)
    await page.close()
  })
})

describe('sheets', () => {
  it.each([390, 768, 1440])('the choices at %ipx: up from 60%% of their height in 260 ms while the page dims, down in 180 ms', async (width) => {
    const page = await visitor({ width })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await button(page, 'Customize Latte').click()
    const sheet = page.getByRole('dialog')
    await sheet.waitFor()
    const running = () => page.evaluate(() => document.getAnimations().flatMap((animation) => {
      const name = (animation as CSSAnimation).animationName
      const target = (animation.effect as KeyframeEffect).target as HTMLElement
      if (!['content', 'overlay'].includes(target.dataset.slot ?? '')) return []
      return [{ slot: target.dataset.slot, name, ms: animation.effect!.getTiming().duration }]
    }).sort((a, b) => a.slot!.localeCompare(b.slot!)))
    // Opened again, read at once.
    await expect.poll(async () => (await running()).length).toBe(0)
    const box = (await sheet.boundingBox())!
    if (width < 640) expect(Math.round(box.y + box.height)).toBe(844)
    else expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(10)
    await page.keyboard.press('Escape')
    expect(await running()).toEqual([{ slot: 'content', name: 'sheet-out', ms: 180 }, { slot: 'overlay', name: 'dim-out', ms: 180 }])
    await sheet.waitFor({ state: 'detached' })

    const opening = await page.evaluate(async () => {
      [...document.querySelectorAll('button')].find(b => b.checkVisibility() && b.getAttribute('aria-label') === 'Customize Latte')!.click()
      for (let frame = 0; frame < 60 && !document.querySelector('[role="dialog"]'); frame++) await new Promise(resolve => requestAnimationFrame(resolve))
      const [slide] = document.querySelector('[role="dialog"]')!.getAnimations() as CSSAnimation[]
      const [dim] = document.querySelector('[data-slot="overlay"]')!.getAnimations() as CSSAnimation[]
      return [slide!.animationName, slide!.effect!.getTiming().duration, (slide!.effect as KeyframeEffect).getKeyframes()[0]!.transform, dim!.animationName, dim!.effect!.getTiming().duration]
    })
    expect(opening).toEqual(['sheet-in', 260, 'translateY(60%)', 'fade-in', 200])
    await page.close()
  })
})

describe('an order', () => {
  it('placed: its voucher rises and the number pops, once; ready: the number pops and one short sound plays after a tap', { timeout: 60_000 }, async () => {
    const page = await visitor()
    const order = await placeOne(page)
    await expect.poll(() => played(page)).toEqual(expect.arrayContaining([
      expect.objectContaining({ on: expect.stringContaining('voucher'), from: { opacity: 0, transform: 'translateY(28px) scale(0.97)' }, ms: 380 }),
      expect.objectContaining({ on: expect.stringMatching(/^h1/), from: { transform: 'scale(0.7)' }, ms: 460 }),
    ]))
    // It rises in place of the slide.
    expect(await slides(page)).toEqual([])

    // Opened again, it's just there.
    await page.goto(url(`/c/nuk/orders/${order.id}`), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: /^Your number/ }).waitFor()
    expect((await played(page)).filter(one => /voucher|^h1/.test(one.on))).toEqual([])

    await page.mouse.click(5, 400)
    let status: Order['status'] = 'preparing'
    await page.route(`**/api/c/nuk/shop/orders/${order.id}`, route => route.fulfill({ json: { ...order, status } }))
    await page.getByText('We are making your order').waitFor({ timeout: 20_000 })
    expect(await page.evaluate(() => (window as unknown as { notes: number[] }).notes)).toEqual([])
    status = 'ready'
    await page.getByText('Ready. Show this number at the counter').waitFor({ timeout: 20_000 })
    expect((await played(page)).filter(one => one.on.startsWith('h1'))).toMatchObject([{ from: { transform: 'scale(1)' }, ms: 460 }])
    await expect.poll(() => page.evaluate(() => (window as unknown as { notes: number[] }).notes)).toEqual([660, 880])
    await page.close()
  })

  it('its note reaches the counter, where no name stands in for the one nobody gave', async () => {
    const page = await visitor({ width: 768 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await button(page, 'Add Banana Bread to order').click()
    await page.getByRole('link', { name: /^View order, 1 item/ }).click()
    await page.getByLabel('Note for the cafe').fill('Less ice\nទឹកកកតិច')
    await page.getByLabel('Note for the cafe').blur()
    await button(page, 'Place order').click()
    const number = (await page.getByRole('heading', { name: /^Your number \d{3}$/ }).getAttribute('aria-label'))!.slice(-3)

    const counter = await createPage(undefined, { viewport: { width: 1180, height: 820 } })
    await asNewVisitor(counter)
    await counter.goto(url('/c/nuk/counter'), { waitUntil: 'hydration' })
    await counter.getByLabel('Email').fill(seed.customers.cashier.email)
    await counter.getByLabel('Password', { exact: true }).fill(seed.customers.cashier.password)
    await button(counter, 'Sign in').click()
    await counter.getByRole('button', { name: new RegExp(`^Open order ${number}`) }).click()
    await counter.getByText('Less ice', { exact: false }).filter({ visible: true }).first().waitFor()
    await counter.getByText('ទឹកកកតិច', { exact: false }).filter({ visible: true }).first().waitFor()
    expect(await counter.getByText(/^(Guest|Customer)$/).count()).toBe(0)
    await page.close()
    await counter.close()
  })
})

describe('an empty screen', () => {
  const SWAY = { name: 'sway', ms: 3200, rounds: 'endless', from: 'rotate(-2deg)', middle: 'rotate(2deg)' }
  /** The empty screen titled `title`: its drawing's sway and the block's way in, or null without motion. */
  const motionOf = (page: Page, title: string) => page.getByRole('status').filter({ has: page.getByText(title, { exact: true }), visible: true }).evaluate((block) => {
    const [settle] = block.getAnimations() as CSSAnimation[]
    const drawing = block.querySelector('svg > g')!
    const [sway] = drawing.getAnimations() as CSSAnimation[]
    const style = getComputedStyle(block)
    const timing = sway?.effect?.getTiming()
    const frames = (sway?.effect as KeyframeEffect | undefined)?.getKeyframes()
    return {
      enters: [style.animationName, style.animationDuration].join(' '),
      settled: settle?.playState,
      foot: getComputedStyle(drawing).transformOrigin,
      sway: sway ? { name: sway.animationName, ms: timing!.duration, rounds: timing!.iterations === Infinity ? 'endless' : timing!.iterations, from: frames![0]!.transform, middle: frames![1]!.transform } : null,
      fits: document.documentElement.scrollWidth <= innerWidth,
    }
  })

  const screens: { name: string, title: string, text: string, action?: string, widths?: number[], open: (page: NuxtPage) => Promise<unknown> }[] = [
    { name: 'the order', title: 'Your order is empty', text: 'Your next coffee is waiting.', action: 'See the menu', open: page => page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' }) },
    { name: 'the card beside the menu', title: 'Your order is empty', text: 'Your next coffee is waiting.', widths: [1440], open: page => page.goto(url('/c/nuk'), { waitUntil: 'hydration' }) },
    { name: 'no orders', title: 'No orders yet', text: 'Your orders will show here.', action: 'See the menu', open: page => page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' }) },
    {
      name: 'a search without a match', title: 'We found no “lateee”', text: 'Try a shorter word.', action: 'Clear search',
      open: async (page) => {
        await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
        await button(page, 'Search the menu').click()
        await page.getByRole('searchbox', { name: 'Search the menu' }).fill('lateee')
      },
    },
    {
      name: 'a menu that isn\'t ready', title: 'The menu is coming soon', text: 'Please check again later.',
      open: async (page) => {
        await page.route('**/api/c/nuk/public/menu*', async (route) => {
          const response = await route.fetch()
          await route.fulfill({ response, json: { ...await response.json(), categories: [] } })
        })
        await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
        await page.getByRole('link', { name: 'See the menu' }).click()
      },
    },
    {
      name: 'an order that isn\'t there', title: 'We can’t find this order', text: 'It may be from another phone or account.', action: 'See the menu',
      open: async (page) => {
        await placeOne(page)
        await page.goto(url('/c/nuk/orders/nope'), { waitUntil: 'hydration' })
      },
    },
    {
      name: 'no internet', title: 'No internet', text: 'Check your connection, then try again.', action: 'Try again',
      open: async (page) => {
        allowBrowserProblems(/request failed: GET \/api\//)
        await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
        await page.route('**/api/c/nuk/public/**', route => route.abort('internetdisconnected'))
        await page.getByRole('link', { name: 'See the menu' }).click()
      },
    },
  ]
  for (const { name, title, text, action, widths = [390, 768, 1440], open } of screens) {
    it(`${name}: the drawing sways, the block settles in, one line and one button, and still with less motion`, { timeout: 60_000 }, async () => {
      const page = await visitor()
      await page.setViewportSize({ width: widths[0]!, height: 844 })
      await open(page)
      const block = page.getByRole('status').filter({ has: page.getByText(title, { exact: true }), visible: true })
      await block.waitFor()
      for (const width of widths) {
        await page.setViewportSize({ width, height: 844 })
        expect(await motionOf(page, title)).toMatchObject({ enters: 'settle 0.36s', sway: SWAY, fits: true })
        await block.getByText(text, { exact: true }).waitFor()
        expect(await block.getByRole('button').or(block.getByRole('link')).allInnerTexts()).toEqual(action ? [action] : [])
      }
      await page.emulateMedia({ reducedMotion: 'reduce' })
      expect(await motionOf(page, title)).toMatchObject({ enters: 'none 0s', sway: null })
      await page.close()
    })
  }

  it('no internet, then back: Try again shows the menu', async () => {
    allowBrowserProblems(/request failed: GET \/api\//)
    const page = await visitor()
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    await page.route('**/api/c/nuk/public/**', route => route.abort('internetdisconnected'))
    await page.getByRole('link', { name: 'See the menu' }).click()
    await page.getByText('No internet').waitFor()
    await page.unroute('**/api/c/nuk/public/**')
    await button(page, 'Try again').click()
    await page.getByRole('article', { name: 'Banana Bread' }).waitFor()
    await page.close()
  })
})

describe('with less motion', () => {
  it('nothing slides, rises, pops or glides: screens, sheets, the bar, the quantity and the voucher only fade or are there', { timeout: 60_000 }, async () => {
    const page = await visitor({ calm: true })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await button(page, 'Add Banana Bread to order').click()
    await page.getByRole('link', { name: /^View order/ }).waitFor()
    await button(page, 'Customize Latte').click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Increase quantity of Latte' }).click()
    // Reka may hold an exit for a moment: only what moves counts.
    const moving = () => page.evaluate(() => document.getAnimations().flatMap((animation) => {
      const frames = (animation.effect as KeyframeEffect).getKeyframes()
      return frames.some(frame => 'transform' in frame && frame.transform !== 'none') ? [(animation as CSSAnimation).animationName ?? 'script'] : []
    }))
    expect(await moving()).toEqual([])
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await tab(page, 'Orders').click()
    await expect.poll(async () => (await slides(page)).length).toBe(1)
    await page.goBack()
    await placeOne(page, 'Blueberry Muffin')
    await page.waitForTimeout(300)
    for (const one of await played(page)) expect(one.from, one.on).not.toHaveProperty('transform')
    await page.close()
  })
})
