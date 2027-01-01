import type { Page } from 'playwright-core'
import { createPage, getBrowser, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { PublicMenu, PublicMenuItem } from '#shared/contracts/public-menu'
import { clientHeaders } from './support/client-address'
import { allowBrowserProblems } from './support/browser-problems'
import { builtFile } from './support/built-files'
import { setupE2e, toast } from './support/mock-api'
import { sharedAs } from './support/share'

await setupE2e()

// The customer menu, server-rendered (D93, D95), against the e2e server's seeded database
// (support/seed.ts): the Standard sample menu (D94) at "Riverside" (open around the clock) and
// "Zeta Kiosk" (no hours: closed). The refresh test changes only its own tab’s menu response.
// Items with a time rule (the croissants, Affogato) come and go with the clock: tests avoid them.

const seed = inject('shopSeed')

/** Opens a page; collects errors, and Vue's "Hydration completed but contains mismatches". */
// The cafe's own address: the site's root is the platform's (D221).
async function open(width = 1440, path = '/c/nuk') {
  const page = await createPage()
  const problems: string[] = []
  // Hydration is the shared check's (D251, support/browser-problems.ts): it names the element.
  page.on('console', (message) => {
    if (message.type() === 'error' && !/hydration/i.test(message.text())) problems.push(`${message.text()} ${message.location().url}`)
  })
  page.on('pageerror', error => problems.push(error.message))
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 })
  await page.goto(url(path), { waitUntil: 'hydration' })
  await heading(page, 'Coffee').waitFor()
  return { page, problems }
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true })
const visible = (locator: ReturnType<Page['getByRole']>) => locator.filter({ visible: true })
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name, exact: true })
const panel = (page: Page) => page.getByRole('complementary', { name: 'Your order' })
const dialog = (page: Page) => page.getByRole('dialog')

/** Opens the menu with 12 different lines already in the order (stored as the browser keeps it). */
async function openWithLongOrder(width: number, height = width < 640 ? 844 : 900) {
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
  const items = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)]).filter(item => !item.soldOut).slice(0, 12)
  expect(items).toHaveLength(12)
  const lines = items.map(item => ({ itemId: item.id, variationId: item.variations.find(v => !v.soldOut)!.id, modifierIds: item.modifierGroups.flatMap(group => group.modifiers.slice(0, group.minSelect).map(m => m.id)), quantity: 1, name: item.name }))
  const page = await createPage()
  await page.addInitScript(([branch, stored]) => localStorage.setItem('nuk-cafe:cart', JSON.stringify({ [branch]: stored })), [seed.openBranchId, lines] as const)
  await page.setViewportSize({ width, height })
  await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
  await heading(page, 'Coffee').waitFor()
  return page
}

/** Records every class added in the page from now on, to see a transition that lasts 150–500 ms. */
async function watchClasses(page: Page) {
  await page.evaluate(() => {
    const seen = new Set<string>()
    Object.assign(window, { seenClasses: seen })
    new MutationObserver(records => records.forEach(r => (r.target as Element).classList?.forEach(c => seen.add(c))))
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] })
  })
  return () => page.evaluate(() => [...(window as unknown as { seenClasses: Set<string> }).seenClasses])
}

/** Fully inside the window, top to bottom. */
async function onScreen(page: Page, locator: ReturnType<Page['getByRole']>) {
  const box = (await locator.boundingBox())!
  return box.y >= 0 && box.y + box.height <= page.viewportSize()!.height
}

/** The page doesn't scroll sideways. */
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/** The heading is on screen, not under the sticky header. */
async function inViewBelowHeader(page: Page, name: string) {
  const header = (await page.locator('header').boundingBox())!
  const box = (await heading(page, name).boundingBox())!
  return box.y >= header.y + header.height - 1 && box.y + box.height <= page.viewportSize()!.height
}

describe('the customer menu, server-rendered', () => {
  it('sends a picture and the page\'s address for a shared link, whichever address was shared (D339)', async () => {
    for (const shared of ['/c/nuk', '/c/nuk?utm_source=telegram']) {
      expect(await sharedAs(url(shared))).toMatchObject({
        'og:title': 'NUK Cafe menu',
        'og:type': 'website',
        'og:url': url('/c/nuk'),
        'og:image': url('/pwa/icon-512.png'),
        'twitter:card': 'summary',
      })
    }
    const picture = await fetch(url('/pwa/icon-512.png'))
    expect([picture.status, picture.headers.get('content-type')]).toEqual([200, 'image/png'])
  })

  it('sends the menu in the page itself: readable without JavaScript', async () => {
    const html = await (await fetch(url('/c/nuk'))).text()
    expect(html).toContain('Khmer Iced Coffee')
    expect(html).toContain('<title>Menu · NUK Cafe</title>')
    expect(html).toMatch(/<meta name="description" content="Browse the NUK Cafe menu/)
    const context = await (await getBrowser()).newContext({ javaScriptEnabled: false })
    const page = await context.newPage()
    await page.goto(url('/c/nuk'))
    // Any count: Affogato (Late night, Fri and Sat 21:00–01:00) joins the section then.
    await page.getByRole('heading', { name: /^Espresso Bar · \d+ items$/ }).first().waitFor({ timeout: 10_000 })
    expect(await page.getByText('Salted Caramel Latte').first().isVisible()).toBe(true)
    await context.close()
  })

  it('loads none of the admin\'s calendar, date or time fields, even after opening a popover (D123)', async () => {
    const page = await createPage()
    const scripts: Promise<string>[] = []
    page.on('response', (response) => {
      if (response.request().resourceType() === 'script') scripts.push(response.text())
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    // "All categories" is a popover: Reka UI's namespaced barrel used to bring the calendar with it.
    await visible(page.getByRole('button', { name: 'All categories' })).click()
    await page.getByRole('list', { name: 'All categories' }).waitFor()
    const code = (await Promise.all(scripts)).join('\n')
    expect(code.length).toBeGreaterThan(100_000)
    expect(['CalendarRoot', 'DateFieldRoot', 'TimeFieldRoot'].filter(part => code.includes(part))).toEqual([])
  })

  it('keeps the admin a browser-only app: its page carries no content', async () => {
    const html = await (await fetch(url('/c/nuk/admin/login'))).text()
    expect(html).not.toContain('Sign in')
    expect(html).not.toContain('Khmer Iced Coffee')
  })

  it('hydrates without mismatches, at desktop and phone width', async () => {
    for (const width of [1440, 390]) {
      const { page, problems } = await open(width)
      await card(page, 'Banana Bread').waitFor()
      expect(problems).toEqual([])
      await page.close()
    }
  })
})

describe('the customer menu', () => {
  it('moves the tabs with the scroll, and scrolls to the category a tab names', async () => {
    const { page } = await open()
    expect(await tab(page, 'Coffee').getAttribute('aria-current')).toBe('true')
    await tab(page, 'Tea').click()
    await expect.poll(() => tab(page, 'Tea').getAttribute('aria-current')).toBe('true')
    await expect.poll(() => inViewBelowHeader(page, 'Tea')).toBe(true)
    await page.mouse.wheel(0, -20_000)
    await expect.poll(() => tab(page, 'Coffee').getAttribute('aria-current')).toBe('true')
  })

  it('"All categories" goes to a sub-category and marks it', async () => {
    const { page } = await open()
    await visible(page.getByRole('button', { name: 'All categories' })).click()
    const tree = page.getByRole('list', { name: 'All categories' })
    await tree.getByRole('button', { name: 'Show Tea sub-categories' }).click()
    await tree.getByRole('button', { name: /^Milk Tea/ }).click()
    await expect.poll(() => tree.isVisible()).toBe(false)
    await expect.poll(() => tab(page, 'Tea').getAttribute('aria-current')).toBe('true')
    await visible(page.getByRole('button', { name: 'All categories' })).click()
    // The Tea tab is marked as soon as the scroll reaches Tea; Milk Tea only once its own section
    // does (the smooth scroll can still be moving under load): wait for it.
    await expect.poll(() => tree.getByRole('button', { name: /^Milk Tea/ }).getAttribute('aria-current')).toBe('true')
  })

  it('adds an item with nothing to choose in one tap; the slot becomes a stepper; the panel totals it', async () => {
    const { page } = await open()
    const bread = card(page, 'Banana Bread')
    await visible(bread.getByRole('button', { name: 'Add Banana Bread to order' })).click()
    await visible(bread.getByRole('button', { name: 'Increase quantity of Banana Bread' })).click()
    await panel(page).getByText('$4.50').first().waitFor()
    await visible(bread.getByRole('button', { name: 'Decrease quantity of Banana Bread' })).click()
    await visible(bread.getByRole('button', { name: 'Decrease quantity of Banana Bread' })).click()
    await visible(bread.getByRole('button', { name: 'Add Banana Bread to order' })).waitFor()
    await panel(page).getByText('Your order is empty').waitFor()
  })

  it('keeps a noted line intact after the plain quantity reaches zero', async () => {
    const { page } = await open()
    const bread = card(page, 'Banana Bread')
    const add = visible(bread.getByRole('button', { name: 'Add Banana Bread to order' }))
    await add.click()
    await visible(bread.getByRole('button', { name: 'Increase quantity of Banana Bread' })).click()
    await panel(page).getByRole('button', { name: 'Add a note' }).click()
    await panel(page).getByLabel('Note for Banana Bread').fill('Warm')
    await add.click()
    const field = visible(bread.getByRole('textbox', { name: 'Quantity of Banana Bread' }))
    for (const value of ['0.5', '2x', '1e1', '-1']) {
      await field.fill(value)
      await field.press('Enter')
      await expect.poll(() => field.inputValue()).toBe('1')
    }
    await visible(bread.getByRole('button', { name: 'Decrease quantity of Banana Bread' })).click()
    await add.waitFor()
    await expect.poll(() => panel(page).getByRole('textbox', { name: 'Quantity of Banana Bread' }).count()).toBe(1)
    // The departing row keeps its hidden note field until the leave animation finishes.
    await expect.poll(() => panel(page).getByLabel('Note for Banana Bread').count()).toBe(1)
    expect(await panel(page).getByRole('textbox', { name: 'Note for Banana Bread' }).inputValue()).toBe('Warm')
    expect(await panel(page).getByRole('textbox', { name: 'Quantity of Banana Bread' }).inputValue()).toBe('2')
  })

  it('requires the whole addition to fit and recalculates capacity after changing extras', async () => {
    const { page } = await open()
    const latte = card(page, 'Latte')
    const choose = async () => {
      await latte.getByRole('button', { name: 'Latte', exact: true }).click()
      await dialog(page).getByRole('radio', { name: /Oat milk/ }).click()
    }
    const field = dialog(page).getByRole('textbox', { name: 'Quantity of Latte' })
    const add = dialog(page).getByRole('button', { name: /^Add to order/ })
    await choose()
    await field.fill('19')
    await field.press('Enter')
    await add.click()
    await visible(latte.getByText('19 in order')).waitFor()
    await choose()
    await dialog(page).getByText('You can add up to 1 more of this choice.').waitFor()
    await dialog(page).getByRole('button', { name: 'Increase quantity of Latte' }).click()
    expect(await dialog(page).getByRole('button', { name: 'Reduce quantity' }).isDisabled()).toBe(true)
    const shot = dialog(page).getByRole('checkbox', { name: /Extra shot/ })
    await shot.click()
    expect(await add.isEnabled()).toBe(true)
    await shot.click()
    await dialog(page).getByRole('button', { name: 'Decrease quantity of Latte' }).click()
    await add.click()
    await visible(latte.getByText('20 in order')).waitFor()
    await choose()
    expect(await dialog(page).getByRole('button', { name: 'Limit reached' }).isDisabled()).toBe(true)
  })

  it('opens the detail for an item with choices: says what\'s missing, prices the choice, then "2 in order"', async () => {
    const { page } = await open()
    const latte = card(page, 'Latte')
    await visible(latte.getByRole('button', { name: 'Customize Latte' })).click()
    await dialog(page).getByRole('radio', { name: 'Large' }).click()
    await dialog(page).getByRole('radio', { name: 'Iced' }).click()
    await dialog(page).getByRole('button', { name: 'Choose Milk' }).click()
    await dialog(page).getByText('Choose 1 more.').waitFor()
    await dialog(page).getByRole('radio', { name: /Oat milk/ }).click()
    await dialog(page).getByRole('checkbox', { name: /Extra shot/ }).click()
    await dialog(page).getByRole('button', { name: 'Increase quantity of Latte' }).click()
    // Latte $2.50 + Large $0.50 + Iced $0.25 + Oat milk $0.50 + Extra shot $0.50 = $4.25, two of them.
    await dialog(page).getByRole('button', { name: 'Add to order · $8.50' }).click()
    await expect.poll(() => dialog(page).count()).toBe(0)
    await visible(latte.getByText('2 in order')).waitFor()
    await panel(page).getByText('Large, Iced · Oat milk, Extra shot').waitFor()
  })

  it('a ticked box pops in with its tick and shrinks out when unticked; the quantity rolls up and down (D264)', async () => {
    const { page } = await open()
    await card(page, 'Latte').getByRole('button', { name: 'Latte', exact: true }).click()
    const vanilla = dialog(page).getByRole('checkbox', { name: 'Vanilla' })
    await vanilla.click()
    const indicator = vanilla.locator('[data-slot="indicator"]')
    expect(await indicator.evaluate(el => getComputedStyle(el).animationName)).toBe('pop-in')
    expect(await indicator.locator('[data-slot="icon"]').evaluate(el => getComputedStyle(el).animationName)).toBe('tick')
    // Reka keeps the box until its exit animation ends: it is there, unchecked, for a moment.
    const exits = await vanilla.evaluate(async (box) => {
      if (!(box instanceof HTMLElement)) throw new Error('The Vanilla checkbox is not an HTML element')
      const states: string[] = []
      new MutationObserver(() => states.push(box.querySelector('[data-slot="indicator"]')?.getAttribute('data-state') ?? 'gone'))
        .observe(box, { subtree: true, childList: true, attributes: true })
      box.click()
      await new Promise(resolve => setTimeout(resolve, 400))
      return states
    })
    expect(exits).toContain('unchecked')
    expect(exits.at(-1)).toBe('gone')

    const seen = await watchClasses(page)
    await dialog(page).getByRole('button', { name: 'Increase quantity of Latte' }).click()
    await expect.poll(seen).toContain('roll-up-enter-active')
    await dialog(page).getByRole('button', { name: 'Decrease quantity of Latte' }).click()
    await expect.poll(seen).toContain('roll-down-enter-active')
    expect(await dialog(page).getByRole('textbox', { name: 'Quantity of Latte' }).inputValue()).toBe('1')
  })

  it('keeps add-on limits: a third syrup can\'t be picked', async () => {
    const { page } = await open()
    await card(page, 'Latte').getByRole('button', { name: 'Latte', exact: true }).click()
    await dialog(page).getByRole('checkbox', { name: 'Vanilla' }).click()
    await dialog(page).getByRole('checkbox', { name: 'Caramel' }).click()
    expect(await dialog(page).getByRole('checkbox', { name: 'Hazelnut' }).isDisabled()).toBe(true)
  })

  it('releases withdrawn extras and blocks invalid choices in a mixed order after a refresh', async () => {
    const page = await createPage()
    await page.clock.install()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    await card(page, 'Latte').getByRole('button', { name: 'Latte', exact: true }).click()
    await dialog(page).getByRole('radio', { name: /Oat milk/ }).click()
    const syrup = (name: string) => dialog(page).getByRole('checkbox', { name })
    await syrup('Vanilla').click()
    await syrup('Caramel').click()
    let limit = 2
    await page.route('**/api/c/nuk/public/menu*', async (route) => {
      const response = await route.fetch()
      const menu = await response.json() as PublicMenu
      const items = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)])
      const latte = items.find(item => item.name === 'Latte')!
      const group = latte.modifierGroups.find(g => g.modifiers.some(m => m.name === 'Vanilla'))!
      group.modifiers = group.modifiers.filter(m => m.name !== 'Caramel')
      group.maxSelect = limit
      await route.fulfill({ response, json: menu })
    })
    await page.clock.runFor('01:01')
    await dialog(page).getByText(/Some add-ons are no longer available/).waitFor()
    expect(await syrup('Vanilla').isChecked()).toBe(true)
    await syrup('Hazelnut').click()
    await dialog(page).getByRole('button', { name: /^Add to order/ }).click()
    for (const extra of ['Oat milk', 'Vanilla', 'Hazelnut']) await panel(page).getByText(extra, { exact: false }).waitFor()
    limit = 1
    await page.clock.runFor('01:01')
    await panel(page).getByText(/Remove this item and add it again/).waitFor()
    await panel(page).getByText('1 item', { exact: true }).waitFor()
    expect(await panel(page).getByRole('button', { name: 'Review order' }).isDisabled()).toBe(true)
    expect(await panel(page).getByRole('link', { name: 'Review order' }).count()).toBe(0)
    await panel(page).getByRole('button', { name: 'Remove Latte' }).click()
    await expect.poll(() => panel(page).getByRole('link', { name: 'Review order' }).isEnabled()).toBe(true)
  })

  it('shows a sold-out item as sold out, not orderable', async () => {
    const { page } = await open()
    expect(await visible(card(page, 'Cheese Foam Cold Brew').getByRole('button', { name: 'Sold out' })).isDisabled()).toBe(true)
  })

  it('can choose an in-stock version that differs in both options', async () => {
    const { page } = await open()
    const response = await page.request.get(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))
    const menu = await response.json() as PublicMenu
    const tea = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Earl Grey')!
    const unavailable = tea.variations.filter(version => ['Regular, Iced', 'Large, Hot'].includes(version.label))
    expect(unavailable).toHaveLength(2)
    expect(unavailable.every(version => !version.soldOut)).toBe(true)

    // Set stock as the counter on a separate request context from the customer.
    const staff = await getBrowser()
    const context = await staff.newContext({ extraHTTPHeaders: { origin: new URL(url('/')).origin, ...clientHeaders() } })
    try {
      const signIn = await context.request.post(url('/api/auth/sign-in/email'), {
        data: { email: seed.customers.cashier.email, password: seed.customers.cashier.password },
      })
      expect(signIn.status()).toBe(200)
      const stock = url(`/api/c/nuk/counter/${seed.openBranchId}/sold-out`)
      const variationIds = unavailable.map(version => version.id)
      try {
        const switched = await context.request.put(stock, { data: { variationIds, soldOut: true } })
        expect(switched.status()).toBe(200)
        await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
        await card(page, 'Earl Grey').getByRole('button', { name: 'Earl Grey', exact: true }).click()
        const choices = dialog(page)
        const radio = (name: string) => choices.getByRole('radio', { name: new RegExp(`^${name}\\b`) })
        expect(await radio('Regular').isChecked()).toBe(true)
        expect(await radio('Hot').isChecked()).toBe(true)
        expect(await radio('Iced').isEnabled()).toBe(true)
        await radio('Large').click()
        expect(await radio('Iced').isChecked()).toBe(true)
        await choices.getByRole('button', { name: /^Add to order/ }).click()
        await panel(page).getByText('Large, Iced', { exact: true }).waitFor()
      }
      finally {
        const restored = await context.request.put(stock, { data: { variationIds, soldOut: false } })
        expect(restored.status()).toBe(200)
      }
    }
    finally {
      await context.close()
    }
  })

  it('keeps the order across a reload, after the page has hydrated', async () => {
    const { page, problems } = await open()
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await expect.poll(() => visible(card(page, 'Banana Bread').getByRole('textbox', { name: 'Quantity of Banana Bread' })).inputValue()).toBe('1')
    expect(problems).toEqual([])
  })

  it('pairs the cheapest size with its own offer and includes required milk on the card', async () => {
    const page = await createPage()
    await page.clock.install()
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await heading(page, 'Coffee').waitFor()
    await page.route('**/api/c/nuk/public/menu*', async (route) => {
      const response = await route.fetch()
      const menu = await response.json() as PublicMenu
      const items = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)])
      const latte = items.find(item => item.name === 'Latte')!
      latte.name = 'Fixture Latte'
      const fixed = { id: 'fixed', name: 'Small saving', label: '$0.50 off' }
      const percent = { id: 'percent', name: 'Large saving', label: '10% off' }
      latte.promotion = percent
      latte.variations.forEach((version, index) => {
        version.soldOut = false
        version.regularPriceMinor = index === 0 ? 300 : 1000
        version.priceMinor = index === 0 ? 250 : 900
        version.promotion = index === 0 ? fixed : percent
      })
      latte.modifierGroups = [{
        id: 'milk', name: 'Milk', minSelect: 1, maxSelect: 1,
        modifiers: [
          { id: 'oat', name: 'Oat', priceDeltaMinor: 75, isDefault: true },
          { id: 'soy', name: 'Soy', priceDeltaMinor: 50, isDefault: false },
        ],
      }]
      await route.fulfill({ response, json: menu })
    })
    await page.clock.runFor('01:01')
    const label = await card(page, 'Fixture Latte').innerText()
    expect.soft(label).toContain('$0.50 off')
    expect.soft(label).not.toContain('10% off')
    expect.soft(label).toContain('from $3.00')
    expect(label).toContain('$3.50')
  })

  it('refreshes an open offer and closes it when only a different offer remains', async () => {
    const page = await createPage()
    await page.clock.install()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await heading(page, 'Coffee').waitFor()
    let discount = 25
    await page.route('**/api/c/nuk/public/menu*', async (route) => {
      const response = await route.fetch()
      const menu = await response.json() as PublicMenu
      const items = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)])
      const latte = items.find(item => item.name === 'Latte')!
      const bread = items.find(item => item.name === 'Banana Bread')!
      const coffee = { id: 'coffee', name: 'Coffee special', label: `${discount}% off` }
      const bakery = { id: 'bakery', name: 'Bakery special', label: '10% off' }
      const details = { posterUrl: '/favicon.svg?original', posterSmallUrl: '/favicon.svg?small', endsOn: null, description: 'Available today' }
      menu.promotions = [{ ...bakery, ...details, itemIds: [bread.id] }]
      if (discount) menu.promotions.unshift({ ...coffee, ...details, itemIds: [latte.id] })
      latte.promotion = discount ? coffee : null
      bread.promotion = bakery
      for (const item of [latte, bread]) {
        for (const version of item.variations) {
          version.regularPriceMinor = item.promotion ? 400 : null
          version.priceMinor = 400 - (item === latte ? discount : 10) * 4
          version.promotion = item.promotion
        }
      }
      await route.fulfill({ response, json: menu })
    })
    await page.clock.runFor('01:01')
    // The row shows the poster's small copy; the opened offer, the original (D310).
    const special = page.getByRole('article').filter({ has: page.getByRole('button', { name: 'Coffee special' }) })
    expect(await special.locator('img').getAttribute('src')).toBe('/favicon.svg?small')
    await page.getByRole('button', { name: 'Coffee special' }).click()
    const offer = dialog(page)
    expect(await offer.getByRole('img', { name: 'Poster: Coffee special' }).getAttribute('src')).toBe('/favicon.svg?original')
    await offer.getByText('25% off', { exact: true }).waitFor()
    await offer.getByText('$3.00', { exact: true }).waitFor()

    discount = 10
    await page.clock.runFor('01:01')
    await offer.getByText('$3.60', { exact: true }).waitFor()
    await offer.getByText('10% off', { exact: true }).waitFor()
    expect(await offer.getByText('25% off').count()).toBe(0)

    discount = 0
    await page.clock.runFor('01:01')
    await offer.waitFor({ state: 'hidden' })
    expect(await page.getByRole('button', { name: 'Coffee special' }).count()).toBe(0)
    await page.getByRole('button', { name: 'Bakery special' }).click()
    await offer.getByText('Banana Bread', { exact: true }).waitFor()
  })

  it('highlights both Khmer and Latin searches on the same menu card', async () => {
    const page = await createPage()
    await page.clock.install()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await heading(page, 'Coffee').waitFor()
    const name = 'កាហ្វេ Latte'
    await page.route('**/api/c/nuk/public/menu*', async (route) => {
      const response = await route.fetch()
      const menu = await response.json() as PublicMenu
      const items = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)])
      items.find(item => item.name === 'Latte')!.name = name
      await route.fulfill({ response, json: menu })
    })
    await page.clock.runFor('01:01')
    const drink = card(page, name)
    await drink.first().waitFor()
    const search = page.getByRole('searchbox', { name: 'Search the menu' })
    for (const query of ['កាហ្វេ', 'Latte']) {
      await search.fill(query)
      await search.press('Enter')
      await expect.poll(() => drink.locator('h3 mark').allTextContents()).toEqual([query])
      expect(await drink.locator('h3 button').textContent()).toBe(name)
    }
  })

  it('searches by name or description, grouped by place, with the same cards; nothing found says so', async () => {
    const { page } = await open()
    const search = page.getByRole('searchbox', { name: 'Search the menu' })
    await search.fill('latte')
    await page.getByText(/results for "latte"/).waitFor()
    await page.getByRole('heading', { name: 'Tea → Milk Tea' }).waitFor()
    expect(await tab(page, 'Coffee').count()).toBe(0)
    await search.fill('lattte')
    await page.getByText('No items match "lattte"').waitFor()
    await page.getByRole('button', { name: 'Clear search' }).last().click()
    await tab(page, 'Coffee').waitFor()
  })
})

describe('the order beside the menu and in its drawer (D124)', () => {
  it('a long order keeps its title and "Review order" on screen: only the lines scroll', async () => {
    const page = await openWithLongOrder(1440)
    await panel(page).getByText('12 items').waitFor()
    const review = panel(page).getByRole('link', { name: 'Review order' })
    expect(await onScreen(page, review)).toBe(true)
    const lines = panel(page).getByRole('list', { name: 'Items in your order' })
    expect(await lines.evaluate((list) => {
      const scroller = list.closest('.overflow-y-auto')!
      return scroller.scrollHeight > scroller.clientHeight
    })).toBe(true)
    await lines.evaluate((list) => {
      const scroller = list.closest('.overflow-y-auto')!
      scroller.scrollTo({ top: scroller.scrollHeight })
    })
    expect(await onScreen(page, panel(page).getByRole('heading', { name: 'Your order' }))).toBe(true)
    expect(await onScreen(page, review)).toBe(true)
  })

  it('removes a line with its trash; the stepper stops at 1 (only the trash removes)', async () => {
    const { page } = await open()
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    const lines = panel(page).getByRole('list', { name: 'Items in your order' })
    expect(await lines.getByRole('button', { name: 'Decrease quantity of Banana Bread' }).isDisabled()).toBe(true)
    await lines.getByRole('button', { name: 'Remove Banana Bread' }).click()
    await panel(page).getByText('Your order is empty').waitFor()
  })

  it('the panel\'s height travels with the rows when a line goes; at once with reduced motion (D268)', async () => {
    // Tall enough that all 12 lines fit: the panel's own height changes, not only the scroll.
    const page = await openWithLongOrder(1440, 2400)
    await panel(page).getByText('12 items').waitFor()
    const lines = panel(page).getByRole('list', { name: 'Items in your order' })
    // How far the box's height animation travels when the first line goes: read from the animation
    // itself, not sampled mid-way. "12 items" shows while the panel still slides open from the empty
    // state, so first wait until nothing in it moves: a removal during that slide continues it, and
    // the test measured the opening instead. None within a second: 0.
    const removeFirst = () => lines.evaluate(async (list) => {
      const box = list.parentElement!.parentElement!
      for (let frame = 0; frame < 120 && box.getAnimations({ subtree: true }).length; frame++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
      }
      list.querySelector<HTMLButtonElement>(':scope > li:not([aria-hidden]) button[aria-label^="Remove "]')!.click()
      for (let frame = 0; frame < 60; frame++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        const slide = box.getAnimations().find(animation => (animation.effect as KeyframeEffect | null)?.getKeyframes().some(keyframe => 'height' in keyframe))
        if (slide) {
          const keyframes = (slide.effect as KeyframeEffect).getKeyframes()
          return Number.parseFloat(String(keyframes[0]!.height)) - Number.parseFloat(String(keyframes.at(-1)!.height))
        }
      }
      return 0
    })

    expect(await removeFirst()).toBeGreaterThan(20)
    await panel(page).getByText('11 items').waitFor()

    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await removeFirst()).toBe(0)
  })

  it('a note box opens by its height and, closed, can\'t be reached (D268)', async () => {
    const page = await openWithLongOrder(1440)
    await panel(page).getByText('12 items').waitFor()
    const line = panel(page).getByRole('listitem').first()
    const state = () => line.evaluate((row) => {
      const field = row.querySelector('textarea')!
      return { inert: field.closest('[inert]') !== null, height: field.closest('.grid')!.getBoundingClientRect().height }
    })

    expect(await state()).toEqual({ inert: true, height: 0 })
    const midway = await line.evaluate(async (row) => {
      const grid = row.querySelector('textarea')!.closest('.grid')!
      ;[...row.querySelectorAll('button')].find(button => button.textContent?.includes('Add a note'))!.click()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { height: grid.getBoundingClientRect().height, full: grid.firstElementChild!.scrollHeight }
    })
    expect(midway.height).toBeLessThan(midway.full)
    await expect.poll(async () => (await state()).height).toBeGreaterThan(50)
    expect((await state()).inert).toBe(false)

    await line.getByRole('button', { name: 'Remove note' }).click()
    await expect.poll(state).toEqual({ inert: true, height: 0 })
  })

  it('a line added below the scroll is brought into view (D268)', async () => {
    const page = await openWithLongOrder(1440)
    await panel(page).getByText('12 items').waitFor()
    const lines = panel(page).getByRole('list', { name: 'Items in your order' })
    await lines.evaluate(list => list.closest('.overflow-y-auto')!.scrollTo({ top: 0 }))
    await visible(page.getByRole('main').getByRole('button', { name: /^Add .* to order$/ })).first().click()
    await panel(page).getByText('13 items').waitFor()
    await expect.poll(() => lines.evaluate((list) => {
      const scroller = list.closest('.overflow-y-auto')!.getBoundingClientRect()
      const last = list.lastElementChild!.getBoundingClientRect()
      return last.top >= scroller.top && last.bottom <= scroller.bottom
    })).toBe(true)
  })

  it('a removed line fades out where it stood while the next slides up; at once with reduced motion (D263)', async () => {
    const page = await openWithLongOrder(1440)
    await panel(page).getByText('12 items').waitFor()
    const lines = panel(page).getByRole('list', { name: 'Items in your order' })
    // Clicks the first line's trash in the page and reads the list on the next task: Vue has
    // rendered the removal, and the 200 ms leave is still running.
    const removeFirst = () => lines.evaluate(async (list) => {
      const [first, second] = [...list.children] as HTMLElement[]
      const top = first!.offsetTop
      first!.querySelector<HTMLButtonElement>('button[aria-label^="Remove "]')!.click()
      await new Promise(resolve => setTimeout(resolve))
      return {
        stillThere: first!.isConnected,
        position: first!.style.position,
        pinnedAt: first!.offsetTop === top,
        hidden: first!.getAttribute('aria-hidden') === 'true' && first!.inert,
        nextMoving: second!.classList.contains('list-move'),
      }
    })

    expect(await removeFirst()).toEqual({ stillThere: true, position: 'absolute', pinnedAt: true, hidden: true, nextMoving: true })
    await panel(page).getByText('11 items').waitFor()
    await expect.poll(() => lines.evaluate(list => list.children.length)).toBe(11)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await removeFirst()).toMatchObject({ stillThere: false, position: '' })
    expect(await lines.evaluate(list => list.children.length)).toBe(10)
  })

  it('a line\'s card: the quantity without a keyboard on touch screens, typed on a computer, at most 20; a note carried to Review order (D128)', async () => {
    const { page } = await open()
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    const line = panel(page).getByRole('listitem', { name: 'Banana Bread' })
    const field = line.getByRole('textbox', { name: 'Quantity of Banana Bread' })
    expect(await field.getAttribute('inputmode')).toBe('none')

    await line.getByRole('button', { name: 'Increase quantity of Banana Bread' }).click()
    await expect.poll(() => field.inputValue()).toBe('2')
    await line.getByText('$4.50').waitFor()
    await field.fill('35')
    await field.press('Enter')
    await expect.poll(() => field.inputValue()).toBe('20')
    expect(await line.getByRole('button', { name: 'Increase quantity of Banana Bread' }).isDisabled()).toBe(true)
    await field.fill('2x')
    await field.blur()
    await expect.poll(() => field.inputValue()).toBe('20')
    await field.fill('abc')
    await field.blur()
    await expect.poll(() => field.inputValue()).toBe('20')

    await line.getByRole('button', { name: 'Add a note' }).click()
    await line.getByRole('textbox', { name: 'Note for Banana Bread' }).fill('Warm please')
    await expect.poll(() => line.getByRole('button', { name: 'Add a note' }).count()).toBe(0)
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await expect.poll(() => page.getByRole('textbox', { name: 'Note for Banana Bread' }).inputValue()).toBe('Warm please')
  })

  it('"Clear order" asks first; Cancel keeps the order, "Remove all" empties it', async () => {
    const page = await openWithLongOrder(1440)
    await panel(page).getByRole('button', { name: 'Clear order' }).click()
    await dialog(page).getByText('All 12 items will be removed from your order.').waitFor()
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => dialog(page).count()).toBe(0)
    expect(await panel(page).getByText('12 items').isVisible()).toBe(true)
    await panel(page).getByRole('button', { name: 'Clear order' }).click()
    // The lines leave one after another, 40 ms apart (the last four with the ninth), each pinned
    // where it stood: every line measured before any was taken out of the flow (D264). By its
    // label, not its role: behind the open dialog the page is hidden from roles.
    await page.locator('ul[aria-label="Items in your order"]').evaluate((list) => {
      const leaving: { top: string, delay: string }[] = []
      new MutationObserver(records => records.forEach(({ target }) => {
        const li = target as HTMLElement
        if (li.parentElement === list && li.getAttribute('aria-hidden') === 'true') leaving.push({ top: li.style.top, delay: li.style.transitionDelay })
      })).observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-hidden'] })
      Object.assign(window, { leaving })
    })
    await dialog(page).getByRole('button', { name: 'Remove all' }).click()
    const leaving = () => page.evaluate(() => (window as unknown as { leaving: { top: string, delay: string }[] }).leaving)
    await expect.poll(async () => (await leaving()).length).toBe(12)
    const lines = await leaving()
    expect(lines.map(line => line.delay)).toEqual(['0ms', '40ms', '80ms', '120ms', '160ms', '200ms', '240ms', '280ms', '320ms', '320ms', '320ms', '320ms'])
    const tops = lines.map(line => Number.parseFloat(line.top))
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
    expect(new Set(tops).size).toBe(12)
    await panel(page).getByText('Your order is empty').waitFor()
    expect(await panel(page).getByRole('button', { name: 'Clear order' }).count()).toBe(0)
  })

  it('on a phone, the sheet keeps its title and "Review order" while the lines scroll', async () => {
    const page = await openWithLongOrder(390)
    await page.getByRole('toolbar', { name: 'Your order' }).getByRole('button', { name: 'View order' }).click()
    const sheet = dialog(page)
    await sheet.getByText('12 items').waitFor()
    const body = sheet.locator('[data-slot="body"]').first()
    expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
    await body.evaluate(element => element.scrollTo({ top: element.scrollHeight }))
    // Polled: the sheet slides up when it opens.
    await expect.poll(() => onScreen(page, sheet.getByRole('link', { name: 'Review order' }))).toBe(true)
    expect(await onScreen(page, sheet.getByRole('heading', { name: 'Your order' }))).toBe(true)
  })

  it('on a tablet, the order opens from the right, the full height', async () => {
    const page = await openWithLongOrder(768, 1024)
    await page.getByRole('toolbar', { name: 'Your order' }).getByRole('button', { name: 'View order' }).click()
    await dialog(page).getByText('12 items').waitFor()
    // Wait for the slide-in to end before measuring.
    await expect.poll(async () => Math.round((await dialog(page).boundingBox())!.x + (await dialog(page).boundingBox())!.width)).toBe(768)
    const box = (await dialog(page).boundingBox())!
    expect(box.height).toBeGreaterThan(1000)
    expect(await onScreen(page, dialog(page).getByRole('link', { name: 'Review order' }))).toBe(true)
    // The lines scroll at the drawer's edge: their scrollbar isn't inset by the drawer's padding.
    const lines = (await dialog(page).locator('[data-slot="body"]').first().boundingBox())!
    expect(Math.round(lines.x + lines.width)).toBe(768)
  })
})

describe('the header at every width (D124)', () => {
  it('fits without scrolling sideways, from 320 px to desktop', async () => {
    for (const width of [320, 390, 768, 1024, 1440]) {
      const { page } = await open(width)
      expect(await noSidewaysScroll(page), `at ${width} px`).toBe(true)
      await page.close()
    }
  })

  it('below lg, Appearance is in the account menu, also signed out; on a phone, on the account page (D341)', async () => {
    const isDark = (page: Page) => page.evaluate(() => document.documentElement.classList.contains('dark'))
    for (const width of [768, 390]) {
      const { page } = await open(width)
      expect(await page.getByRole('button', { name: /Switch to (dark|light) mode/ }).filter({ visible: true }).count()).toBe(0)
      if (width < 640) {
        expect(await visible(page.getByRole('button', { name: 'Account' })).count()).toBe(0)
        await visible(page.getByRole('link', { name: 'Account' })).click()
      }
      else {
        await visible(page.getByRole('button', { name: 'Account' })).click()
      }
      await page.getByRole('link', { name: 'Create account' }).waitFor()
      await page.getByRole('button', { name: 'Dark' }).click()
      await expect.poll(() => isDark(page)).toBe(true)
      await page.getByRole('button', { name: 'Light' }).click()
      await expect.poll(() => isDark(page)).toBe(false)
      await page.close()
    }
  })
})

describe('the customer menu on a phone', () => {
  it('says so when the order\'s file can\'t be downloaded, and the next tap opens it (D313)', async () => {
    allowBrowserProblems(/OrderDrawer|Failed to load resource|_nuxt/)
    const file = builtFile('features/menu/components/OrderDrawer.vue')
    const page = await createPage()
    await page.route(`**${file}`, route => route.abort('connectionfailed'))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    const view = page.getByRole('button', { name: 'View order' })
    await view.click()
    await toast(page, 'Could not open your order').waitFor()
    expect(await dialog(page).count()).toBe(0)

    await page.unroute(`**${file}`)
    await view.click()
    await dialog(page).getByRole('list', { name: 'Items in your order' }).getByText('Banana Bread').first().waitFor()
    await page.close()
  })

  it('a card far below the screen shows the stored order once near, and takes a tap that arrives before it is ready, once (D313)', async () => {
    const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
    const simple = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)])
      .filter(item => !item.soldOut && item.variations.length === 1 && !item.modifierGroups.length)
    const [stored, tapped] = simple.slice(-2) as [PublicMenuItem, PublicMenuItem]
    const page = await createPage()
    await page.addInitScript(([branch, line]) => localStorage.setItem('nuk-cafe:cart', JSON.stringify({ [branch]: [line] })), [seed.openBranchId, { itemId: stored.id, variationId: stored.variations[0]!.id, modifierIds: [], quantity: 2, name: stored.name }] as const)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await visible(page.getByRole('toolbar', { name: 'Your order' }).getByText('2 items')).waitFor()

    // Not brought to life yet: Vue has put no handler on its button. Clicked in the page, so nothing scrolls first.
    const before = await card(page, tapped.name).evaluate((element) => {
      const button = [...element.querySelectorAll('button')].find(b => b.checkVisibility() && /^Add /.test(b.getAttribute('aria-label') ?? ''))!
      const ready = Object.getOwnPropertySymbols(button).some(symbol => symbol.description === '_vei')
      button.click()
      return ready
    })
    expect(before).toBe(false)
    await visible(page.getByRole('toolbar', { name: 'Your order' }).getByText('3 items')).waitFor()

    await card(page, stored.name).scrollIntoViewIfNeeded()
    await visible(card(page, stored.name).getByRole('button', { name: `Change quantity of ${stored.name}, 2 in order` })).waitFor()
    await page.close()
  })

  it('rows with a round button; the order bar appears after the first add and opens the order', async () => {
    const { page } = await open(390)
    expect(await page.getByRole('toolbar', { name: 'Your order' }).count()).toBe(0)
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    const bar = page.getByRole('toolbar', { name: 'Your order' })
    await visible(bar.getByText('1 item')).waitFor()
    await bar.getByRole('button', { name: 'View order' }).click()
    await dialog(page).getByText('$2.25').first().waitFor()
  })

  it('the icon button opens the categories sheet; choosing closes it and scrolls there', async () => {
    const { page } = await open(390)
    await visible(page.getByRole('button', { name: 'All categories' })).click()
    await dialog(page).getByRole('button', { name: /^Frappé/ }).click()
    await expect.poll(() => dialog(page).count()).toBe(0)
    await expect.poll(() => tab(page, 'Frappé').getAttribute('aria-current')).toBe('true')
    await expect.poll(() => inViewBelowHeader(page, 'Frappé')).toBe(true)
  })

  it('search takes over the header, Back leaves it', async () => {
    const { page } = await open(390)
    await visible(page.getByRole('button', { name: 'Search the menu' })).click()
    await page.getByRole('searchbox', { name: 'Search the menu' }).filter({ visible: true }).fill('tea')
    await page.getByText(/results? for "tea"/).waitFor()
    await page.getByRole('button', { name: 'Close search' }).click()
    await tab(page, 'Coffee').waitFor()
  })
})

describe('branches and table QR codes', () => {
  it('a scanned table orders for that table, until switched to pickup', async () => {
    const { page } = await open(1440, `/table/${seed.openTableToken}`)
    expect(new URL(page.url()).pathname).toBe('/c/nuk')
    await page.getByRole('button', { name: 'Order type: Table T01' }).click()
    await page.getByRole('button', { name: 'Switch to pickup' }).click()
    await page.getByRole('button', { name: 'Order type: Pickup' }).waitFor()
  })

  it('a table at a closed branch shows its menu, closed: one warning, adding disabled', async () => {
    const { page } = await open(1440, `/table/${seed.closedTableToken}`)
    await page.getByText('Zeta Kiosk', { exact: false }).filter({ visible: true }).first().waitFor()
    await page.getByText('Closed now', { exact: true }).waitFor()
    await page.getByText('Online ordering isn\'t available right now.').waitFor()
    expect(await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).isDisabled()).toBe(true)
  })

  it('a QR code that doesn\'t work says so, with no link into a guessed cafe (D221)', async () => {
    const page = await createPage()
    await page.goto(url('/table/Zz9zZz9zZz9zZz9zZz9zZz'), { waitUntil: 'hydration' })
    await page.getByText('This table\'s QR code doesn\'t work').waitFor()
    await page.getByText('Ask the staff for help, or open the cafe\'s menu from its own link.').waitFor()
    expect(await page.locator('a[href^="/c/"]').count()).toBe(0)
  })
})

// An item's own address (D145): the admin's View on menu, or a shared link.
describe('an item\'s address', () => {
  it('opens that item\'s detail on the menu; closing it leaves the address', async () => {
    const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
    const latte = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(sub => sub.items)]).find(item => item.name === 'Latte')!
    // Not `open()`: it waits for a heading, and the open item hides the page behind it.
    const page = await createPage()
    const problems: string[] = []
    // Hydration is the shared check's (D251, support/browser-problems.ts): it names the element.
    page.on('console', (message) => {
      if (message.type() === 'error' && !/hydration/i.test(message.text())) problems.push(message.text())
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url(`/c/nuk?item=${latte.id}`), { waitUntil: 'hydration' })
    await dialog(page).getByRole('heading', { name: 'Latte' }).waitFor({ timeout: 8000 })
    await page.keyboard.press('Escape')
    await dialog(page).waitFor({ state: 'hidden', timeout: 8000 })
    await expect.poll(() => new URL(page.url()).searchParams.has('item')).toBe(false)
    expect(problems).toEqual([])
  })

  it('says so when the item isn\'t on the menu (a draft, archived, or outside its hours)', async () => {
    const { page } = await open(390, '/c/nuk?item=not-on-the-menu')
    await page.getByText('This item isn\'t on the menu right now').first().waitFor()
    expect(await dialog(page).count()).toBe(0)
  })
})
