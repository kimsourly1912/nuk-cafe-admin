import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { setupE2e } from './support/mock-api'
import { asNewVisitor } from './support/client-address'

await setupE2e()

// Which photos the customer menu asks for, and when (D314): on a phone the first screen's go first,
// and a photo below it is asked for when it's near and the scroll isn't racing past. That rule runs
// from the page's HTML, so the app's files are held back where a test needs it not running.

const menu = url(`/c/${inject('shopSeed').photoLab.slug}`)
const PHONE = { width: 390, height: 844 }

/** Opens the menu, answering its photos; `held` keeps the app from loading until `release`. */
async function openMenu(viewport: { width: number, height: number }, held = false) {
  const page = await createPage()
  await asNewVisitor(page)
  await page.setViewportSize(viewport)
  const asked = new Set<string>()
  await page.route('**/media/**', (route) => {
    asked.add(new URL(route.request().url()).pathname)
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"><rect width="480" height="480" fill="#7a4b2a"/></svg>' })
  })
  let release = () => {}
  if (held) {
    const app = new Promise<void>(resolve => release = resolve)
    await page.route('**/_nuxt/**/*.js', async (route) => {
      await app
      await route.continue().catch(() => {})
    })
  }
  await page.goto(menu, { waitUntil: 'commit' })
  await page.getByRole('article', { name: 'Food 10', exact: true }).waitFor({ state: 'attached' })
  /** The items whose photo has been asked for. */
  const items = async () => {
    const photos = await page.locator('article').evaluateAll(cards => cards.map(card => ({
      name: card.getAttribute('aria-label')!,
      file: card.querySelector('source')?.getAttribute('srcset') ?? card.querySelector('img:not([aria-hidden])')!.getAttribute('src')!,
    })))
    return photos.filter(photo => asked.has(photo.file)).map(photo => photo.name)
  }
  return { page, items, release }
}

/** The items on the screen, and whether each shows its own photo (not a blank one, nor its placeholder). */
const onScreen = (page: Page) => page.locator('article').evaluateAll(cards => cards.flatMap((card) => {
  const photo = card.querySelector<HTMLImageElement>('img:not([aria-hidden])')!
  const box = photo.getBoundingClientRect()
  if (box.bottom <= 0 || box.top >= innerHeight) return []
  return [{ name: card.getAttribute('aria-label')!, shown: photo.complete && photo.currentSrc.includes('/media/') && getComputedStyle(photo).opacity === '1' }]
}))
const allShown = async (page: Page) => {
  const cards = await onScreen(page)
  return cards.length > 0 && cards.every(card => card.shown)
}

describe('the photos a phone asks for (D314)', () => {
  it('asks only for the first screen\'s while the app loads, and for more when someone scrolls before it runs', async () => {
    const { page, items, release } = await openMenu(PHONE, true)
    await expect.poll(() => allShown(page)).toBe(true)
    await page.waitForTimeout(500)
    const first = await items()
    expect(first).toEqual(expect.arrayContaining((await onScreen(page)).map(card => card.name)))
    expect(first).not.toContain('Drinks 10')

    await page.evaluate(() => scrollBy({ top: 1200, behavior: 'instant' }))
    expect((await onScreen(page)).map(card => card.name)).toContain('Drinks 12')
    await expect.poll(() => allShown(page)).toBe(true)
    expect(await items()).not.toContain('Drinks 25')

    // Once the app runs, the cards it brings to life keep their photos.
    release()
    await expect.poll(() => items()).toContain('Drinks 18')
    await expect.poll(() => allShown(page)).toBe(true)
  })

  it('asks for photos about a screen away once the page has loaded, and not for those a jump passes', async () => {
    const { page, items } = await openMenu(PHONE)
    await expect.poll(() => items()).toContain('Drinks 10')
    expect(await items()).not.toContain('Drinks 18')

    await page.getByRole('button', { name: 'Food', exact: true }).first().click()
    await expect.poll(async () => (await onScreen(page)).map(card => card.name)).toContain('Food 5')
    await expect.poll(() => allShown(page)).toBe(true)
    await page.waitForTimeout(500)
    expect(await items()).not.toContain('Drinks 18')

    // Read slowly, a passed one is still asked for.
    await page.getByRole('article', { name: 'Drinks 18', exact: true }).scrollIntoViewIfNeeded()
    await expect.poll(() => allShown(page)).toBe(true)
    expect(await items()).toContain('Drinks 18')
  })

  it('makes a wider screen wait for nothing', async () => {
    const { page, items, release } = await openMenu({ width: 1280, height: 900 }, true)
    await expect.poll(() => allShown(page)).toBe(true)
    expect((await items()).length).toBeGreaterThan(8)
    release()
  })
})
