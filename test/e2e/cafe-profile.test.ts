import { createPage, url } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import type { CafeProfile, CafeSettings } from '../../shared/contracts/cafe'
import { failures, mockApi, NUK_PROFILE, setupE2e, toast } from './support/mock-api'
import { uploadedImage } from './support/uploads'

await setupE2e()

// Cafe → Cafe profile (D143): the cafe's name and logo, shown in the sidebar, the tab title, the
// menu and the counter. The web address is read-only.

const SAVED: CafeSettings = { ...NUK_PROFILE, logoAssetId: null, version: 2 }

/** A real PNG of `width` × `height`, drawn in the page (the crop modal has to open it). */
async function logoFile(page: Page, width = 600, height = 400, clear = false) {
  const bytes = await page.evaluate(async ([w, h, isClear]) => {
    const canvas = document.createElement('canvas')
    canvas.width = w!
    canvas.height = h!
    const context = canvas.getContext('2d')!
    context.fillStyle = '#7a4b2a'
    // `clear`: only the middle is drawn, the rest is transparent.
    if (isClear) context.fillRect(w! / 2 - 20, h! / 2 - 20, 40, 40)
    else context.fillRect(0, 0, w!, h!)
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!), 'image/png'))
    return [...new Uint8Array(await blob.arrayBuffer())]
  }, [width, height, clear ? 1 : 0])
  return { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(bytes) }
}

/** Picks a logo file; the crop dialog opens over the form. */
async function chooseLogo(page: Page, clear = false) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Upload|Replace) logo$/ }).click()])
  await chooser.setFiles(await logoFile(page, 600, 400, clear))
  const dialog = page.getByRole('dialog', { name: 'Crop logo' })
  await dialog.getByTestId('crop-frame').waitFor()
  return dialog
}

async function open(options: { width?: number, conflictOnce?: Partial<CafeSettings> } = {}) {
  let settings = SAVED
  let conflict = Boolean(options.conflictOnce)
  const theirs = options.conflictOnce
  const saved: unknown[] = []
  const page = await createPage()
  await page.setViewportSize({ width: options.width ?? 1440, height: 900 })
  await mockApi(page, {
    // The profile everyone reads follows the saved settings, as the server's does.
    'GET /cafes/nuk': (): CafeProfile => ({ slug: settings.slug, name: settings.name, logoUrl: settings.logoUrl, status: settings.status }),
    'GET /admin/cafe': () => settings,
    'PATCH /admin/cafe': ({ body }) => {
      saved.push(body)
      if (conflict) {
        conflict = false
        settings = { ...settings, version: settings.version + 1, ...theirs }
        throw failures.conflict('VERSION_CONFLICT', 'The cafe was changed by someone else. Reload it and try again.')
      }
      const input = body as { version: number, name: string, logoAssetId: string | null }
      settings = { ...settings, name: input.name, logoAssetId: input.logoAssetId, logoUrl: input.logoAssetId ? `/media/${input.logoAssetId}.webp` : null, version: input.version + 1 }
      return settings
    },
    'POST /admin/media': () => ({ id: 'asset-9', url: '/media/asset-9.webp' }),
  })
  await page.goto(url('/c/nuk/admin/cafe'), { waitUntil: 'hydration' })
  await page.getByRole('heading', { name: 'Name and logo' }).waitFor()
  return { page, saved }
}

const sidebarName = (page: Page) => page.getByRole('button', { name: /Admin: cafe menu$/ })

describe('Cafe profile', () => {
  it('saves a new name and logo; the sidebar and the tab title follow', async () => {
    const { page, saved } = await open()
    expect(await sidebarName(page).textContent()).toContain('NUK Cafe Admin')
    await expect.poll(() => page.title()).toBe('Cafe profile · NUK Cafe Admin')
    // The address is the platform team's: shown, not editable.
    await page.getByRole('link', { name: /\/c\/nuk$/ }).waitFor()
    expect(await page.getByRole('button', { name: 'Save changes' }).first().isDisabled()).toBe(true)

    await page.getByLabel('Cafe name').fill('Nuk Coffee House')
    const dialog = await chooseLogo(page)
    // Cropped before upload: the file is the cropped WebP/JPEG, not the picked PNG.
    const upload = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/admin/media'))
    await dialog.getByRole('button', { name: 'Use photo' }).click()
    const request = await upload
    expect(request.postData()).toMatch(/filename="logo\.(webp|jpg)"/)
    // The 600 × 400 photo's square is 400 px; the logo is only shown small, so its file is 256 px.
    expect(await uploadedImage(page, request, 'file')).toMatchObject({ width: 256, height: 256 })
    await page.getByRole('button', { name: 'Replace logo' }).waitFor()
    await page.getByText('Nuk Coffee House', { exact: true }).waitFor()

    await page.getByRole('button', { name: 'Save changes' }).first().click()
    await toast(page, 'Cafe profile saved').waitFor()
    expect(saved).toEqual([{ version: 2, name: 'Nuk Coffee House', logoAssetId: 'asset-9' }])
    await expect.poll(() => sidebarName(page).textContent()).toContain('Nuk Coffee House Admin')
    await expect.poll(() => page.title()).toBe('Cafe profile · Nuk Coffee House Admin')
    expect(await sidebarName(page).locator('img').getAttribute('src')).toBe('/media/asset-9.webp')
  })

  it('frames the logo square; cancelling the crop uploads nothing and changes nothing', async () => {
    const { page, saved } = await open()
    const dialog = await chooseLogo(page)
    // A 600 × 400 photo in a square frame: the frame is square.
    const frame = (await dialog.getByTestId('crop-frame').boundingBox())!
    expect(Math.abs(frame.width - frame.height)).toBeLessThan(1)
    let uploaded = false
    await page.route('**/api/c/nuk/admin/media', async (route) => {
      uploaded = true
      await route.fallback()
    })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Upload logo' }).waitFor()
    expect(uploaded).toBe(false)
    expect(await page.getByRole('button', { name: 'Save changes' }).first().isDisabled()).toBe(true)
    expect(saved).toEqual([])
  })

  it('a transparent logo stays transparent, and is on white where the browser can\'t write WebP (Safari)', async () => {
    const { page } = await open()
    const upload = async () => {
      const dialog = await chooseLogo(page, true)
      const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/admin/media'))
      await dialog.getByRole('button', { name: 'Use photo' }).click()
      const file = await uploadedImage(page, await sent, 'file')
      await page.getByRole('button', { name: 'Replace logo' }).waitFor()
      return file
    }
    const webp = await upload()
    expect(webp).toMatchObject({ type: 'image/webp' })
    expect(webp!.corner[3]).toBe(0)

    // Safari: asked for WebP, the canvas gives PNG.
    await page.evaluate(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
        return toBlob.call(this, done, type === 'image/webp' ? 'image/png' : type, quality)
      }
    })
    expect(await upload()).toMatchObject({ type: 'image/jpeg', corner: [255, 255, 255, 255] })
  })

  it('asks before leaving while the logo uploads', async () => {
    const { page } = await open()
    const answer = Promise.withResolvers<undefined>()
    await page.route('**/api/c/nuk/admin/media', async (route) => {
      await answer.promise
      await route.fallback()
    })
    try {
      const dialog = await chooseLogo(page)
      const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/admin/media'))
      await dialog.getByRole('button', { name: 'Use photo' }).click()
      await sent
      await dialog.waitFor({ state: 'detached' })
      await page.getByRole('link', { name: 'Categories' }).first().click()
      await page.getByText('Discard unsaved changes?').waitFor()
      expect(new URL(page.url()).pathname).toBe('/c/nuk/admin/cafe')
    }
    finally {
      answer.resolve(undefined)
    }
  })

  it('needs a name', async () => {
    const { page, saved } = await open()
    await page.getByLabel('Cafe name').fill('')
    await page.getByLabel('Cafe name').blur()
    await page.getByRole('button', { name: 'Save changes' }).first().click()
    await page.getByText('Cafe name is required').waitFor({ timeout: 5000 })
    expect(saved).toEqual([])
  })

  it('someone else\'s logo meanwhile: Reload takes it and keeps the typed name, and the save keeps both', async () => {
    const { page, saved } = await open({ conflictOnce: { logoAssetId: 'asset-7', logoUrl: '/media/asset-7.webp' } })
    await page.getByLabel('Cafe name').fill('Nuk Coffee House')
    await page.getByRole('button', { name: 'Save changes' }).first().click()
    await page.getByRole('button', { name: 'Reload' }).click()
    await page.getByText('Someone else changed the cafe profile').waitFor({ state: 'detached' })
    expect(await page.getByLabel('Cafe name').inputValue()).toBe('Nuk Coffee House')
    expect(await page.getByText('You both changed the same settings').count()).toBe(0)
    await page.getByRole('button', { name: 'Save changes' }).first().click()
    await toast(page, 'Cafe profile saved').waitFor()
    expect(saved.at(-1)).toEqual({ version: 3, name: 'Nuk Coffee House', logoAssetId: 'asset-7' })
  })

  it('both changed the name: Reload keeps this one, says so, then saves at the new version', async () => {
    const { page, saved } = await open({ conflictOnce: { name: 'Someone else\'s name' } })
    await page.getByLabel('Cafe name').fill('Nuk Coffee House')
    await page.getByRole('button', { name: 'Save changes' }).first().click()
    await page.getByText('Someone else changed the cafe profile').waitFor()
    await page.getByRole('button', { name: 'Reload' }).click()
    await page.getByText('Someone else changed the cafe profile').waitFor({ state: 'detached' })
    expect(await page.getByLabel('Cafe name').inputValue()).toBe('Nuk Coffee House')
    await page.getByText('Your edits were kept for Cafe name. Check them before saving.').waitFor()
    await page.getByRole('button', { name: 'Save changes' }).first().click()
    await toast(page, 'Cafe profile saved').waitFor()
    expect(saved).toEqual([
      { version: 2, name: 'Nuk Coffee House', logoAssetId: null },
      { version: 3, name: 'Nuk Coffee House', logoAssetId: null },
    ])
  })

  it('on a phone, Save is in the bottom bar while there are changes', async () => {
    const { page, saved } = await open({ width: 390 })
    const bar = page.getByRole('toolbar', { name: 'Save' })
    expect(await bar.isVisible()).toBe(false)
    await page.getByLabel('Cafe name').fill('Nuk Coffee House')
    await page.getByLabel('Cafe name').blur()
    await bar.getByRole('button', { name: 'Save changes' }).click()
    await toast(page, 'Cafe profile saved').waitFor()
    expect(saved).toHaveLength(1)
  })

  it('is in the sidebar\'s Cafe group', async () => {
    const { page } = await open()
    await page.getByRole('link', { name: 'Cafe profile' }).waitFor()
  })
})
