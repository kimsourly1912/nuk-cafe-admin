import { readFile } from 'node:fs/promises'
import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { button, compared, ID, openEditor, saveState, sheet, SMALL_DESIGN, thing, tool } from './support/menu-designs'
import { allowBrowserProblems } from './support/browser-problems'
import { beforeUnloadPrevented, failures, setupE2e } from './support/mock-api'

await setupE2e()

// Menu Studio (D345): saving a design, and the files made of it in the browser.

async function download(page: Page, kind: 'PDF' | 'PNG' | 'JPG') {
  await button(page, 'Download').click()
  const dialog = page.getByRole('dialog', { name: 'Download' })
  await dialog.getByRole('radio', { name: kind }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download', exact: true }).click()])
  await dialog.getByText('Done. Look in your downloads.').waitFor()
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}

describe('saving', () => {
  const addTitle = async (page: Page) => {
    await tool(page, 'Text').click()
    await button(page, 'Add a title').click()
  }

  it('saves by itself 3 seconds after the last change', async () => {
    const { page, store } = await openEditor()
    await addTitle(page)
    await page.waitForTimeout(1500)
    expect(store.saves).toHaveLength(0)
    await expect.poll(() => store.saves.length, { timeout: 6000 }).toBe(1)
    await saveState(page).getByText('Saved', { exact: true }).waitFor()
  })

  it('a 409 keeps the work on screen, stops saving, and saves it as a copy', async () => {
    const { page, store } = await openEditor()
    store.keep({ ...store.store.get('design-1')!, version: 7, design: { ...SMALL_DESIGN, things: [] } })
    await addTitle(page)
    await button(page, 'Save').click()
    await page.getByText('Someone else saved this design').waitFor()
    await sheet(page).getByText('Your title').waitFor()
    await button(page, 'Save as a copy').click()
    await page.waitForURL(/design-100$/)
    await sheet(page).getByText('Your title').waitFor()
    expect(store.store.get('design-1')!.version).toBe(7)
    expect(store.saves).toHaveLength(1)
  })

  it('a 409 can load the newest instead', async () => {
    const { page, store } = await openEditor()
    const theirs = { ...SMALL_DESIGN, things: SMALL_DESIGN.things.slice(0, 1) }
    store.keep({ ...store.store.get('design-1')!, version: 7, design: theirs })
    await addTitle(page)
    await button(page, 'Save').click()
    await button(page, 'Load the newest').click()
    await sheet(page).getByText('Your title').waitFor({ state: 'detached' })
    await sheet(page).getByText('Good morning').waitFor({ state: 'detached' })
    await saveState(page).getByText('Saved', { exact: true }).waitFor()
    await addTitle(page)
    await button(page, 'Save').click()
    await expect.poll(() => store.saves.at(-1)?.version).toBe(7)
  })

  it('a failed save says so, and the next change tries again', async () => {
    allowBrowserProblems(/PUT \/api\/c\/nuk\/admin\/menu-designs\/design-1 → 500/)
    const { page, api, store } = await openEditor()
    const works = store.handlers['PUT /admin/menu-designs/{id}']!
    api.set({
      'PUT /admin/menu-designs/{id}': () => {
        throw failures.server()
      },
    })
    await addTitle(page)
    await button(page, 'Save').click()
    await page.getByText('The design was not saved', { exact: true }).first().waitFor()
    expect(await saveState(page).textContent()).toContain('Not saved')
    api.set({ 'PUT /admin/menu-designs/{id}': works })
    await page.getByLabel('Words').fill('Tried again')
    await saveState(page).getByText('Saved', { exact: true }).waitFor({ timeout: 8000 })
    expect(JSON.stringify(store.store.get('design-1')!.design)).toContain('Tried again')
  })

  it('leaving with unsaved changes asks, and nothing is kept in the browser', async () => {
    const { page } = await openEditor()
    expect(await beforeUnloadPrevented(page)).toBe(false)
    await addTitle(page)
    expect(await beforeUnloadPrevented(page)).toBe(true)
    await page.getByRole('link', { name: 'Back to your designs' }).click()
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /keep|stay/i }).click()
    await sheet(page).getByText('Your title').waitFor()
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('Your title')
  })
})

describe('downloading', () => {
  it('a PDF of the paper\'s size, a PNG and a JPG that look like the screen', async () => {
    const { page } = await openEditor({ deviceScaleFactor: 2 })
    await sheet(page).getByText('កាហ្វេទឹកដោះគោទឹកកក').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await expect.poll(() => thing(page, 't3').locator('img').evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.naturalWidth === 480))).toBe(true)
    const screen = await sheet(page).screenshot()

    const pdf = await download(page, 'PDF')
    expect(pdf.name).toBe('wall-menu-a4.pdf')
    const text = pdf.bytes.toString('latin1')
    expect(text).toContain('/MediaBox[0 0 595.28 841.89]')
    expect(text).toContain('/Width 2480/Height 3508')
    await button(page, 'Close').first().click()

    for (const [kind, type] of [['PNG', 'image/png'], ['JPG', 'image/jpeg']] as const) {
      const file = await download(page, kind)
      const { width, height, rows, ink, photos, different } = await compared(page, file.bytes, type, screen)
      expect([width, height]).toEqual([2480, 3508])
      expect(Math.abs(rows[0]! - rows[1]!)).toBeLessThanOrEqual(1)
      ink[0]!.forEach((edge, i) => expect(Math.abs(edge - ink[1]![i]!)).toBeLessThanOrEqual(3))
      expect(photos[1]).toBeGreaterThan(100)
      expect(Math.abs(photos[0]! - photos[1]!)).toBeLessThan(photos[1]! * 0.1)
      expect(different).toBeLessThan(0.005)
      await button(page, 'Close').first().click()
    }
  })

  it('the comparison would notice other fonts', async () => {
    const { page } = await openEditor({ deviceScaleFactor: 2 })
    const screen = await sheet(page).screenshot()
    await page.addStyleTag({ content: '.menu-page, .menu-page * { font-family: monospace !important; }' })
    const { different } = await compared(page, await sheet(page).screenshot(), 'image/png', screen)
    expect(different).toBeGreaterThan(0.005)
  })

  it('says which photo failed, and goes on without it when asked', async () => {
    const { page } = await openEditor()
    await thing(page, 't3').locator('img').first().waitFor()
    await page.route(`**/media/${ID(1)}-card.webp`, route => route.fulfill({ status: 404, body: '' }))
    await button(page, 'Download').click()
    const dialog = page.getByRole('dialog', { name: 'Download' })
    await dialog.getByRole('button', { name: 'Download', exact: true }).click()
    await dialog.getByText('Iced latte. Try again').waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Download without them').click()])
    expect(file.suggestedFilename()).toBe('wall-menu-a4.pdf')
  })

  it('A3 goes down to 200 dpi when the device can\'t, and says so when that fails too', async () => {
    const { page } = await openEditor({ design: { design: { ...SMALL_DESIGN, size: 'a3' } } })
    const limit = (pixels: number) => page.evaluate((most) => {
      const read = Object.getPrototypeOf(document.createElement('canvas').getContext('2d')) as CanvasRenderingContext2D
      const original = CanvasRenderingContext2D.prototype.getImageData
      read.getImageData = function (this: CanvasRenderingContext2D, ...args: Parameters<typeof original>) {
        // As Safari past its limit: an empty canvas and no error.
        return this.canvas.width * this.canvas.height > most ? new ImageData(1, 1) : original.apply(this, args)
      } as typeof original
    }, pixels)
    await limit(10_000_000)
    await button(page, 'Download').click()
    const dialog = page.getByRole('dialog', { name: 'Download' })
    const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download', exact: true }).click()])
    await dialog.getByText('it is 200 dpi').waitFor()
    const text = (await readFile(await file.path())).toString('latin1')
    expect(text).toContain('/Width 2339')
    expect(text).toContain('/MediaBox[0 0 841.89 1190.55]')
    await limit(1000)
    await dialog.getByRole('button', { name: 'Download', exact: true }).click()
    await dialog.getByText('This device can\'t make a picture this large').waitFor()
  })

  it('prints one sheet of the design\'s own size with real text', async () => {
    const { page } = await openEditor({ design: { design: { ...SMALL_DESIGN, size: 'a5' } } })
    await page.evaluate(() => window.print = () => {})
    await button(page, 'Download').click()
    await page.getByRole('dialog', { name: 'Download' }).getByRole('button', { name: 'Print' }).click()
    await expect.poll(() => page.evaluate(() => 'printingDesign' in document.documentElement.dataset)).toBe(true)
    const text = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1')
    expect(text.match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
    const [, width, height] = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(text)!
    expect(Number(width)).toBeCloseTo(419.5, -1)
    expect(Number(height)).toBeCloseTo(595.3, -1)
    expect(text).toContain('/Font')
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    expect(await page.evaluate(() => 'printingDesign' in document.documentElement.dataset)).toBe(false)
  })
})
