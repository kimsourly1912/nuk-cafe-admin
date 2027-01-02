import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import { asNewVisitor } from './support/client-address'
import { allowBrowserProblems } from './support/browser-problems'
import { setupE2e } from './support/mock-api'

// A customer's screens are clear, not soft (D345): all text at least 7:1, what is off or sold out
// 4.5:1, the borders of fields, choices and buttons 3:1, in light and dark. Only the lines that decorate
// (around cards, between rows) are quiet, at most 1.35:1 (D348). Measured on the colors
// the browser painted, over the background really behind each text (docs/reference/ui.md, Customer screens).
await setupE2e()
const seed = inject('shopSeed')

/** What is too pale on the page as it is now: `"text" 5.1:1, needs 7`; and the decorating lines that are too bright. */
const tooPale = (page: Page) => page.evaluate(async () => {
  await Promise.all(document.getAnimations().filter(a => Number.isFinite(Number(a.effect?.getComputedTiming().endTime))).map(a => a.finished.catch(() => {})))
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  type Color = [number, number, number, number]
  /** Any CSS color (they are `oklch`) as the bytes the screen gets. */
  function read(color: string): Color {
    pen.clearRect(0, 0, 1, 1)
    pen.fillStyle = color
    pen.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
    return [r!, g!, b!, a! / 255]
  }
  const over = (top: Color, under: Color): Color => [0, 1, 2].map(i => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Color
  /** The color behind an element: every background up to the page, the dimmed opacity of none. */
  function behind(element: Element | null): Color {
    const layers: Color[] = []
    for (let at = element; at; at = at.parentElement) {
      const color = read(getComputedStyle(at).backgroundColor)
      if (color[3]) layers.push(color)
      if (color[3] === 1) break
    }
    return layers.reduceRight<Color>((under, top) => over(top, under), [255, 255, 255, 1])
  }
  function light([r, g, b]: Color) {
    const [x, y, z] = [r, g, b].map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!
  }
  function contrast(a: Color, b: Color) {
    const [low, high] = [light(a), light(b)].sort((x, y) => x - y)
    return (high! + 0.05) / (low! + 0.05)
  }
  const opacityOf = (element: Element) => {
    let all = 1
    for (let at: Element | null = element; at; at = at.parentElement) all *= Number(getComputedStyle(at).opacity)
    return all
  }
  const seen = (element: Element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest('.sr-only, svg, [aria-hidden="true"]:not([data-testid="rolling-strip"]):not([data-testid="rolling-strip"] *)')
  const off = (element: Element) => Boolean(element.closest(':disabled, [aria-disabled="true"], [data-disabled], [data-sold-out]')) || /sold out/i.test(element.closest('article, li')?.textContent ?? '')
  const found: string[] = []
  let texts = 0
  let borders = 0
  const say = (what: string, ratio: number, needs: number) => ratio < needs && found.push(`"${what}" ${ratio.toFixed(2)}:1, needs ${needs}`)

  for (const element of document.querySelectorAll('body *')) {
    const text = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent!.trim()).join(' ').trim()
    const field = element.matches('input, textarea') ? element as HTMLInputElement : null
    const words = text || field?.placeholder
    if (!words || !seen(element)) continue
    const style = field && !field.value ? getComputedStyle(field, '::placeholder') : getComputedStyle(element)
    const color = read(style.color)
    // The stepper's field: its number is drawn by the strip over it.
    if (!color[3]) continue
    color[3] *= opacityOf(element)
    const back = behind(element)
    texts++
    say(words.slice(0, 40), contrast(over(color, back), back), off(element) ? 4.5 : 7)
  }

  for (const element of document.querySelectorAll('button, a, input, textarea, [role="radio"], [role="checkbox"], [data-slot="item"]')) {
    if (!seen(element) || off(element) || !element.getClientRects().length) continue
    const style = getComputedStyle(element)
    // Nuxt UI draws a border as a ring: a shadow without blur.
    const ring = [...style.boxShadow.matchAll(/((?:oklch|oklab|rgba?|color|lab)\([^)]*\)) 0px 0px 0px ([\d.]+)px/g)].find(([, color, width]) => Number(width) > 0 && read(color!)[3] > 0)?.[1]
    const line = Number.parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' && read(style.borderTopColor)[3] ? style.borderTopColor : undefined
    const edge = ring ?? line
    // Nothing drawn around it, or its own surface already stands out.
    if (!edge) continue
    const back = behind(element.parentElement)
    borders++
    say(`border of ${element.getAttribute('aria-label') ?? (element.textContent!.trim().slice(0, 30) || element.tagName)}`, contrast(over(read(edge), back), back), 3)
  }

  // The lines that decorate: `--ui-border` on anything nobody operates.
  const probe = document.body.appendChild(document.createElement('i'))
  probe.style.color = 'var(--ui-border)'
  const quiet = getComputedStyle(probe).color
  probe.remove()
  const bright: string[] = []
  let lines = 0
  for (const element of document.querySelectorAll('body *')) {
    if (!seen(element) || element.matches('button, a, input, textarea, [role="radio"], [role="checkbox"]')) continue
    const style = getComputedStyle(element)
    const drawn = (['Top', 'Right', 'Bottom', 'Left'] as const).some(side => Number.parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Color`] === quiet) || style.boxShadow.includes(`${quiet} 0px 0px 0px`)
    if (!drawn) continue
    lines++
    const back = behind(element)
    const ratio = contrast(over(read(quiet), back), back)
    if (ratio > 1.35) bright.push(`line of ${element.getAttribute('aria-label') ?? element.tagName} ${ratio.toFixed(2)}:1, at most 1.35`)
  }
  return { found: [...new Set(found)], texts, borders, bright: [...new Set(bright)], lines }
})

for (const mode of ['light', 'dark'] as const) {
  describe(`contrast on a customer's screens, ${mode} (D345)`, () => {
    for (const width of [390, 1440]) {
      it(`${width}px: the menu, the choices, Your order, the order, Orders, Account and the empty screens`, { timeout: 90_000 }, async () => {
        allowBrowserProblems(/shop\/orders/)
        const page = await createPage(undefined, { viewport: { width, height: 900 }, colorScheme: mode })
        await asNewVisitor(page)
        await page.addInitScript(value => localStorage.setItem('nuxt-color-mode', value), mode)
        page.setDefaultTimeout(8000)
        const go = (path: string) => page.goto(url(path), { waitUntil: 'hydration' })
        const button = (name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first()
        async function check(screen: string, least: { texts: number, borders?: number, lines?: number }) {
          // Colors ease to their place.
          await page.waitForTimeout(350)
          const { found, texts, borders, bright, lines } = await tooPale(page)
          expect(found, screen).toEqual([])
          expect(bright, screen).toEqual([])
          // It did look at something.
          expect(texts, `${screen}: texts`).toBeGreaterThanOrEqual(least.texts)
          expect(borders, `${screen}: borders`).toBeGreaterThanOrEqual(least.borders ?? 0)
          expect(lines, `${screen}: lines`).toBeGreaterThanOrEqual(least.lines ?? 0)
        }

        await go('/c/nuk/checkout')
        await page.getByText('Your order is empty').waitFor()
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(mode === 'dark')
        await check('empty order', { texts: 4 })

        await go('/c/nuk')
        await button('Add Banana Bread to order').click()
        await page.getByRole('article', { name: 'Cheese Foam Cold Brew' }).getByText('Sold out', { exact: true }).waitFor()
        await check('the menu', { texts: 30, lines: 10 })
        await button('Customize Latte').click()
        await page.getByRole('dialog').getByText('Temperature').first().waitFor()
        await check('the choices', { texts: 40, borders: 4 })
        await page.getByRole('dialog').getByRole('button', { name: 'Choose Milk' }).click()
        await check('a choice still missing', { texts: 40, borders: 4 })
        await page.getByRole('dialog').getByRole('radio', { name: /Whole milk/ }).click()
        await page.getByRole('dialog').getByRole('button', { name: /^Add \$/ }).click()
        await page.getByRole('dialog').waitFor({ state: 'hidden' })

        await go('/c/nuk/checkout')
        await button('Place order').waitFor()
        await expect.poll(() => button('Place order').isEnabled()).toBe(true)
        await check('Your order', { texts: 12, borders: 1, lines: 3 })
        await button('Remove Banana Bread').click()
        await button('Undo').waitFor()
        await check('a line removed', { texts: 9, borders: 1 })
        await button('Clear all').click()
        await page.getByRole('dialog').getByRole('button', { name: 'Remove all' }).waitFor()
        await check('the question before clearing', { texts: 4 })
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
        await page.getByRole('dialog').waitFor({ state: 'hidden' })

        const answer = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/c/nuk/shop/orders')
        await button('Place order').click()
        const order = await (await answer).json() as Order
        await page.getByRole('heading', { name: /^Your number/ }).waitFor()
        await page.mouse.move(0, 0)
        await check('waiting for payment', { texts: 9 })
        await button('Cancel order').click()
        await page.getByRole('dialog').getByRole('button', { name: 'Keep order' }).waitFor()
        await check('the question before cancelling', { texts: 4 })
        await page.getByRole('dialog').getByRole('button', { name: 'Keep order' }).click()
        await page.getByRole('dialog').waitFor({ state: 'hidden' })
        for (const status of ['preparing', 'ready', 'cancelled'] as const) {
          const at = new Date().toISOString()
          const changed: Partial<Order> = { status, cancellation: status === 'cancelled' ? { at, by: 'customer', reason: null } as unknown as Order['cancellation'] : order.cancellation }
          await page.route(`**/api/c/nuk/shop/orders/${order.id}`, route => route.fulfill({ json: { ...order, ...changed } }))
          await go(`/c/nuk/orders/${order.id}`)
          await page.getByRole('heading', { name: /^Your number/ }).waitFor()
          await check(status, { texts: 8 })
        }
        await page.unroute(`**/api/c/nuk/shop/orders/${order.id}`)
        await go('/c/nuk/orders')
        await page.getByText('Orders on this phone.').waitFor()
        await check('Orders', { texts: 5 })
        await go('/c/nuk/account')
        await page.getByRole('link', { name: 'Create account' }).waitFor()
        await check('Account', { texts: 6 })
        await page.context().close()
      })
    }

    it('a price that changed, an item sold out since, and a promotion', async () => {
      const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
      const bread = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)]).find(item => item.name === 'Banana Bread')!
      const page = await createPage(undefined, { viewport: { width: 390, height: 900 }, colorScheme: mode })
      await asNewVisitor(page)
      await page.addInitScript(({ mode, branch, line }) => {
        localStorage.setItem('nuxt-color-mode', mode)
        localStorage.setItem('nuk-cafe:cart', JSON.stringify({ [branch]: [line] }))
      }, { mode, branch: seed.openBranchId, line: { itemId: bread.id, variationId: bread.variations[0]!.id, modifierIds: [], quantity: 1, name: bread.name } })
      await page.route('**/public/checkout/quote', async (route) => {
        const response = await route.fetch()
        const quote = await response.json()
        quote.orderable = false
        quote.savingsMinor = 50
        quote.lines[0].problem = { code: 'SOLD_OUT', message: 'Sold out' }
        quote.problems = [{ code: 'BRANCH_CLOSED', message: 'This branch is closed.' }]
        await route.fulfill({ response, json: quote })
      })
      await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
      await page.getByText('You save', { exact: true }).waitFor()
      await page.waitForTimeout(350)
      const { found, texts } = await tooPale(page)
      expect(found).toEqual([])
      expect(texts).toBeGreaterThan(8)

      // The measuring itself notices text and borders that are too pale.
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--ui-text-muted', 'var(--ui-color-neutral-500)')
        document.documentElement.style.setProperty('--ui-border-accented', 'var(--ui-border-muted)')
      })
      await page.waitForTimeout(350)
      const pale = (await tooPale(page)).found.join('\n')
      expect(pale).toMatch(/needs 7/)
      expect(pale).toMatch(/border of .* needs 3/)
      await page.context().close()
    })
  })
}
