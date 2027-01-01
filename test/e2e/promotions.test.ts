import { createPage, url } from '@nuxt/test-utils/e2e'
import type { Page, Request } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import type { MarketingPost } from '../../shared/contracts/marketing'
import type { Promotion, PromotionResults } from '../../shared/contracts/menu-promotions'
import { AIRPORT, failures, MENU_COFFEE, MENU_TEA, menuItemSummaryOf, mockApi, MockFailure, pageOf, RIVERSIDE, setupE2e, toast } from './support/mock-api'
import type { MockHandler } from './support/mock-api'
import { allowBrowserProblems } from './support/browser-problems'
import { HIDDEN_PHOTO_DATA, photoWithHiddenData, uploadedImage } from './support/uploads'

await setupE2e()

// Promotions (M1, D163): the library by phase, the editor (what's included, dates, poster,
// publish), the promotion's page with its results, ending and deleting.

const today = new Date().toLocaleDateString('en-CA')
const day = (offset: number) => {
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

const promotionOf = (id: string, name: string, over: Partial<Promotion> = {}): Promotion => ({
  id,
  name,
  description: '',
  status: 'published',
  phase: 'live',
  discount: { kind: 'percent', percent: 20 },
  label: '20% off',
  scope: 'selected',
  items: [],
  categories: [{ id: MENU_COFFEE.id, name: 'Coffee', status: 'active' }],
  branches: [],
  startsOn: day(-1),
  endsOn: day(5),
  poster: null,
  endedAt: null,
  version: 1,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...over,
})

const COFFEE_WEEK = promotionOf('promo-1', 'Coffee week')
const LATE = promotionOf('promo-2', 'Late treats', { phase: 'scheduled', startsOn: day(3), endsOn: day(4), discount: { kind: 'amount', amountMinor: 100 }, label: '$1.00 off' })
const DRAFT = promotionOf('promo-3', 'Tea time', { status: 'draft', phase: 'draft', categories: [{ id: MENU_TEA.id, name: 'Tea', status: 'active' }] })
const OLD = promotionOf('promo-4', 'Opening week', { status: 'ended', phase: 'ended', startsOn: '2026-09-01', endsOn: '2026-09-07' })

const LATTE = menuItemSummaryOf('item-1', 'Latte', { categoryId: MENU_COFFEE.id, categoryName: 'Coffee', status: 'active', priceMinMinor: 350 })
const GREEN = menuItemSummaryOf('item-2', 'Green tea', { categoryId: MENU_TEA.id, categoryName: 'Tea', status: 'active', priceMinMinor: 250 })

interface Options {
  promotions?: Promotion[]
  results?: PromotionResults
  conflictOnce?: boolean
  /** What the other admin's save did, when `conflictOnce`: their fields, or the draft deleted. */
  theirs?: Partial<Promotion> | 'deleted'
  posts?: MarketingPost[]
  /** The first create: saved with its reply lost, or never reaching the server. */
  firstCreate?: 'reply-lost' | 'not-received'
  /** The menu the picker chooses from, when it isn't there at once. */
  items?: MockHandler
  categories?: MockHandler
}

async function open(path: string, options: Options = {}) {
  const store = new Map((options.promotions ?? [COFFEE_WEEK, LATE, DRAFT, OLD]).map(p => [p.id, p]))
  /** What the page sent; a DELETE also records the `version` it put in the query. */
  const sent: { method: string, path: string, version?: string | null, body: unknown }[] = []
  let conflict = options.conflictOnce ?? false
  /** What each `Idempotency-Key` created, as the server keeps it. */
  const created = new Map<string, { body: string, id: string }>()
  const keys: (string | undefined)[] = []
  let firstCreate = options.firstCreate
  const page = await createPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const idOf = (u: URL) => u.pathname.split('/promotions/')[1]!.split('/')[0]!
  const api = await mockApi(page, {
    'GET /admin/menu/promotions': () => [...store.values()],
    'GET /admin/menu/promotions/{id}': ({ url: u }) => store.get(idOf(u)) ?? (() => {
      throw failures.notFound()
    })(),
    'GET /admin/menu/promotions/{id}/results': () => options.results ?? { orders: 0, units: 0, discountMinor: 0, salesMinor: 0, bySource: { telegram: 0, facebook: 0 } },
    'GET /admin/menu/promotions/{id}/posts': () => options.posts ?? [],
    'POST /admin/menu/promotions': ({ body, headers }) => {
      sent.push({ method: 'POST', path: '', body })
      const key = headers['idempotency-key']
      keys.push(key)
      const outcome = firstCreate
      firstCreate = undefined
      if (outcome === 'not-received') throw failures.server()
      const earlier = key ? created.get(key) : undefined
      if (earlier && earlier.body !== JSON.stringify(body)) throw new MockFailure(422, 'IDEMPOTENCY_MISMATCH', 'This request reuses the key of a different request. Start the action again.')
      if (earlier) return store.get(earlier.id) ?? (() => {
        throw failures.notFound()
      })()
      const input = body as Promotion & { publish: boolean }
      const made = promotionOf(`promo-${9 + created.size}`, input.name, { discount: input.discount, status: input.publish ? 'published' : 'draft', phase: input.publish ? 'live' : 'draft', startsOn: input.startsOn, endsOn: input.endsOn, scope: input.scope, categories: [] })
      store.set(made.id, made)
      created.set(key ?? crypto.randomUUID(), { body: JSON.stringify(body), id: made.id })
      if (outcome === 'reply-lost') throw failures.server()
      return made
    },
    'PUT /admin/menu/promotions/{id}': ({ url: u, body }) => {
      sent.push({ method: 'PUT', path: idOf(u), body })
      if (conflict) {
        conflict = false
        const current = store.get(idOf(u))!
        if (options.theirs === 'deleted') store.delete(current.id)
        else store.set(current.id, { ...current, version: current.version + 1, ...(options.theirs ?? { name: 'Someone else' }) })
        throw failures.conflict('VERSION_CONFLICT', 'This promotion was changed by someone else.')
      }
      const current = store.get(idOf(u))!
      const next = { ...current, name: (body as { name: string }).name, version: current.version + 1, updatedAt: new Date().toISOString() }
      store.set(current.id, next)
      return next
    },
    'POST /admin/menu/promotions/{id}/end': ({ url: u, body }) => {
      sent.push({ method: 'POST', path: `${idOf(u)}/end`, body })
      const next = { ...store.get(idOf(u))!, status: 'ended' as const, phase: 'ended' as const, endedAt: new Date().toISOString(), version: 2 }
      store.set(next.id, next)
      return next
    },
    'POST /admin/menu/promotions/{id}/publish': ({ url: u, body }) => {
      sent.push({ method: 'POST', path: `${idOf(u)}/publish`, body })
      const next = { ...store.get(idOf(u))!, status: 'published' as const, phase: 'live' as const, version: 2 }
      store.set(next.id, next)
      return next
    },
    'DELETE /admin/menu/promotions/{id}': ({ url: u, body }) => {
      sent.push({ method: 'DELETE', path: idOf(u), version: u.searchParams.get('version'), body })
      store.delete(idOf(u))
      return null
    },
    'GET /admin/menu/items': options.items ?? (() => pageOf([LATTE, GREEN], 1, 100)),
    ...(options.categories && { 'GET /admin/menu/categories': options.categories }),
    'GET /admin/branches/options': () => [RIVERSIDE],
    'POST /admin/media': () => ({ id: 'asset-9', url: '/media/asset-9.png', mimeType: 'image/png', byteSize: 100 }),
  })
  await page.goto(url(`/c/nuk${path}`), { waitUntil: 'hydration' })
  return { page, sent, store, api, keys }
}

/** Picks a real PNG poster of `width` × `height` (drawn in the page) in the file dialog. */
async function choosePoster(page: Page, width: number, height: number) {
  const bytes = await page.evaluate(async ([w, h]) => {
    const canvas = document.createElement('canvas')
    canvas.width = w!
    canvas.height = h!
    const context = canvas.getContext('2d')!
    context.fillStyle = '#7a4b2a'
    context.fillRect(0, 0, w!, h!)
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!), 'image/png'))
    return [...new Uint8Array(await blob.arrayBuffer())]
  }, [width, height])
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Upload|Replace) poster$/ }).click()])
  await chooser.setFiles({ name: 'poster.png', mimeType: 'image/png', buffer: Buffer.from(bytes) })
}

const card = (page: Page, name: string) => page.getByRole('article').filter({ has: page.getByRole('link', { name, exact: true }) })

describe('Promotions', () => {
  it('lists promotions running first, by phase, with tabs that count them', async () => {
    const { page } = await open('/admin/promotions')
    await card(page, 'Coffee week').waitFor()
    const names = await page.getByRole('article').getByRole('link').allTextContents()
    expect(names.map(n => n.trim())).toEqual(['Coffee week', 'Late treats', 'Tea time', 'Opening week'])
    await expect.poll(() => card(page, 'Coffee week').textContent()).toContain('Ends in 5 days')
    expect(await card(page, 'Late treats').textContent()).toContain('Starts in 3 days')

    await page.getByRole('tab', { name: /Live/ }).click()
    await expect.poll(() => page.getByRole('article').count()).toBe(1)
    expect(await page.getByRole('tab', { name: /Drafts/ }).textContent()).toContain('1')
    await page.getByRole('tab', { name: /Ended/ }).click()
    await card(page, 'Opening week').waitFor()
  })

  it('shows the small copy of the poster in the list, and the original on the promotion', async () => {
    const poster = { id: 'asset-1', url: '/favicon.svg?original', smallUrl: '/favicon.svg?small' }
    const { page } = await open('/admin/promotions', { promotions: [{ ...COFFEE_WEEK, poster }] })
    expect(await card(page, 'Coffee week').locator('img').getAttribute('src')).toBe(poster.smallUrl)
    await card(page, 'Coffee week').getByRole('link', { name: 'Coffee week' }).click()
    const download = page.getByRole('link', { name: 'Download' })
    expect(await download.getAttribute('href')).toBe(poster.url)
    await page.locator(`img[src="${poster.url}"]`).waitFor()
    expect(await page.locator(`img[src="${poster.smallUrl}"]`).count()).toBe(0)
  })

  it('creates a promotion: discount, chosen items, dates, poster, then publishes it', async () => {
    const { page, sent } = await open('/admin/promotions/new', { promotions: [COFFEE_WEEK] })
    await page.getByLabel('Name').fill('Tea festival')
    const percent = page.getByRole('spinbutton').first()
    await percent.fill('15')
    await percent.blur()

    // Nothing chosen: publishing says so.
    await page.getByRole('button', { name: 'Publish' }).click()
    await page.getByText('Choose at least one item or category').waitFor()

    await page.getByRole('button', { name: 'Choose items' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose what\'s included' })
    await picker.getByRole('checkbox', { name: 'Tea', exact: true }).click()
    await picker.getByRole('checkbox', { name: 'Latte' }).click()
    await picker.getByText('2 items included · 1 whole category').waitFor()
    // Latte is all Coffee has: its box shows ticked, but Latte stays an item (itemIds below), so a
    // coffee added later isn't discounted.
    await picker.getByText('Every item now, not ones added later').waitFor()
    await picker.getByRole('button', { name: 'Done' }).click()
    await page.getByRole('list', { name: 'Included' }).getByText('Tea').waitFor()
    // Latte is in Coffee week too: the bigger discount wins, and the page says so.
    await page.getByText('Also covered by “Coffee week” (20% off)').waitFor()

    await page.getByRole('button', { name: '2 weeks' }).click()

    // A 4:5 design goes up as it is framed: no dialog.
    const upload = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/admin/media'))
    await choosePoster(page, 400, 500)
    expect((await upload).postData()).toMatch(/filename="poster\.(webp|jpg)"/)
    await page.getByRole('button', { name: 'Replace poster' }).waitFor()
    expect(await page.getByRole('dialog').count()).toBe(0)

    await page.getByRole('button', { name: 'Publish' }).click()
    await toast(page, 'Promotion "Tea festival" published').waitFor()
    await page.waitForURL(/\/admin\/promotions\/promo-9$/)
    expect(sent).toEqual([{ method: 'POST', path: '', body: {
      name: 'Tea festival',
      description: '',
      discount: { kind: 'percent', percent: 15 },
      scope: 'selected',
      itemIds: [LATTE.id],
      categoryIds: [MENU_TEA.id],
      branchIds: [],
      startsOn: today,
      endsOn: day(13),
      posterId: 'asset-9',
      publish: true,
    } }])
  })

  it('uploads the poster at its own size with a small WebP copy, or a JPEG alone when the browser can\'t make WebP', async () => {
    const { page } = await open('/admin/promotions/new', { promotions: [] })
    const nextUpload = () => page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/admin/media'))
    let upload = nextUpload()
    await choosePoster(page, 1080, 1350)
    let request = await upload
    expect(await uploadedImage(page, request, 'file')).toMatchObject({ type: 'image/webp', width: 1080, height: 1350 })
    expect(await uploadedImage(page, request, 'small')).toMatchObject({ type: 'image/webp', width: 384, height: 480 })
    await page.getByRole('button', { name: 'Replace poster' }).waitFor()

    // Safari: asked for WebP, the canvas gives PNG.
    await page.evaluate(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
        return toBlob.call(this, done, type === 'image/webp' ? 'image/png' : type, quality)
      }
    })
    upload = nextUpload()
    await choosePoster(page, 1080, 1350)
    request = await upload
    expect(await uploadedImage(page, request, 'file')).toMatchObject({ type: 'image/jpeg', width: 1080, height: 1350 })
    expect(await uploadedImage(page, request, 'small')).toBeNull()
    await page.getByRole('button', { name: 'Replace poster' }).waitFor()
  })

  it('a square poster is framed 4:5 first, or kept whole', async () => {
    const { page } = await open('/admin/promotions/new', { promotions: [] })
    const isUpload = (request: Request) => request.method() === 'POST' && request.url().endsWith('/admin/media')

    // Framed: the frame is portrait and the file uploaded is the cropped one, not the picked PNG.
    await choosePoster(page, 500, 500)
    let dialog = page.getByRole('dialog', { name: 'Frame the poster' })
    const frame = (await dialog.getByTestId('crop-frame').boundingBox())!
    expect(frame.width / frame.height).toBeCloseTo(0.8, 1)
    let upload = page.waitForRequest(isUpload)
    await dialog.getByRole('button', { name: 'Use photo' }).click()
    expect((await upload).postData()).toMatch(/filename="poster\.(webp|jpg)"/)
    await page.getByRole('button', { name: 'Replace poster' }).waitFor()

    // Kept whole: the picked file's shape and size.
    await choosePoster(page, 500, 500)
    dialog = page.getByRole('dialog', { name: 'Frame the poster' })
    upload = page.waitForRequest(isUpload)
    await dialog.getByRole('button', { name: 'Keep whole poster' }).click()
    expect(await uploadedImage(page, await upload, 'file')).toMatchObject({ type: 'image/webp', width: 500, height: 500 })
    await dialog.waitFor({ state: 'detached' })
  })

  it('a poster never carries the photo\'s hidden data, ready 4:5 or kept whole (D334)', async () => {
    const { page } = await open('/admin/promotions/new', { promotions: [] })
    const isUpload = (request: Request) => request.method() === 'POST' && request.url().endsWith('/admin/media')
    async function choose(width: number, height: number) {
      const photo = await photoWithHiddenData(page, width, height)
      expect(photo.buffer.includes(HIDDEN_PHOTO_DATA)).toBe(true)
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Upload|Replace) poster$/ }).click()])
      await chooser.setFiles(photo)
    }

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      let upload = page.waitForRequest(isUpload)
      await choose(1080, 1350)
      let request = await upload
      expect(await uploadedImage(page, request, 'file')).toMatchObject({ width: 1080, height: 1350 })
      expect(request.postDataBuffer()!.includes(HIDDEN_PHOTO_DATA)).toBe(false)
      await page.getByRole('button', { name: 'Replace poster' }).waitFor()

      await choose(800, 800)
      const dialog = page.getByRole('dialog', { name: 'Frame the poster' })
      upload = page.waitForRequest(isUpload)
      await dialog.getByRole('button', { name: 'Keep whole poster' }).click()
      request = await upload
      expect(await uploadedImage(page, request, 'file')).toMatchObject({ width: 800, height: 800 })
      expect(request.postDataBuffer()!.includes(HIDDEN_PHOTO_DATA)).toBe(false)
      await dialog.waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Replace poster' }).waitFor()
    }
  })

  it('a poster this browser can\'t open is refused, not sent', async () => {
    const { page } = await open('/admin/promotions/new', { promotions: [] })
    let uploads = 0
    page.on('request', request => request.method() === 'POST' && request.url().endsWith('/admin/media') && uploads++)
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Upload poster' }).click()])
    await chooser.setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') })
    await page.getByText('This image can\'t be opened here.', { exact: false }).waitFor()
    expect(uploads).toBe(0)
  })

  it('closing the frame dialog uploads nothing and keeps the poster it had', async () => {
    const { page } = await open('/admin/promotions/new', { promotions: [] })
    let uploads = 0
    await page.route('**/api/c/nuk/admin/media', async (route) => {
      uploads++
      await route.fallback()
    })
    await choosePoster(page, 500, 500)
    const dialog = page.getByRole('dialog', { name: 'Frame the poster' })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Upload poster' }).waitFor()
    expect(uploads).toBe(0)
  })

  it('saves a draft of a whole-menu amount off with no end date', async () => {
    const { page, sent } = await open('/admin/promotions/new', { promotions: [] })
    await page.getByLabel('Name').fill('Weekend')
    await page.getByRole('radio', { name: /Amount off/ }).click()
    const amount = page.getByRole('spinbutton').first()
    await amount.fill('1.5')
    await amount.blur()
    await page.getByRole('radio', { name: /Whole menu/ }).click()
    await page.getByRole('checkbox', { name: 'No end date' }).click()
    await page.getByRole('button', { name: 'Save draft' }).click()
    await toast(page, 'Draft "Weekend" saved').waitFor()
    expect(sent[0]!.body).toMatchObject({ discount: { kind: 'amount', amountMinor: 150 }, scope: 'menu', itemIds: [], categoryIds: [], endsOn: null, publish: false })
  })

  it('shows a live promotion\'s results, and ends it after asking', async () => {
    const { page, sent } = await open(`/admin/promotions/${COFFEE_WEEK.id}`, { results: { orders: 12, units: 30, discountMinor: 2100, salesMinor: 8400, bySource: { telegram: 0, facebook: 0 } } })
    const results = page.getByRole('region', { name: 'Results' })
    await results.getByText('$21.00').waitFor()
    expect(await results.textContent()).toContain('12')
    expect(await results.textContent()).toContain('$84.00')

    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'End now' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'End promotion' }).click()
    await toast(page, 'Promotion "Coffee week" ended').waitFor()
    expect(sent).toEqual([{ method: 'POST', path: 'promo-1/end', body: { version: 1 } }])
    await page.getByRole('link', { name: 'Run again' }).waitFor()
  })

  it('edits a live promotion; someone else\'s save first offers Reload and keeps the input', async () => {
    const { page, sent } = await open(`/admin/promotions/${COFFEE_WEEK.id}/edit`, { conflictOnce: true })
    await page.getByText('This promotion is live').waitFor()
    const name = page.getByLabel('Name')
    await name.fill('Coffee fortnight')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Someone else changed this promotion').waitFor()
    await page.getByRole('button', { name: 'Reload' }).click()
    expect(await name.inputValue()).toBe('Coffee fortnight')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await toast(page, '"Coffee fortnight" saved').waitFor()
    expect(sent.map(s => (s.body as { version: number }).version)).toEqual([1, 2])
  })

  it('reload takes a price someone else saved, keeps this admin\'s own change, and saves both', async () => {
    const { page, sent } = await open(`/admin/promotions/${COFFEE_WEEK.id}/edit`, { conflictOnce: true, theirs: { discount: { kind: 'percent', percent: 10 }, label: '10% off', endsOn: day(9) } })
    await page.getByLabel('Description').fill('Every coffee, all week.')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByRole('button', { name: 'Reload' }).click()
    await expect.poll(() => page.getByRole('spinbutton').first().inputValue()).toBe('10')
    await page.getByText('Their changes are in the form, with yours kept.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await toast(page, '"Coffee week" saved').waitFor()
    expect(sent[1]!.body).toMatchObject({ version: 2, description: 'Every coffee, all week.', discount: { kind: 'percent', percent: 10 }, startsOn: day(-1), endsOn: day(9) })
  })

  it('reload names what both admins changed, before saving', async () => {
    const { page, sent } = await open(`/admin/promotions/${COFFEE_WEEK.id}/edit`, { conflictOnce: true, theirs: { discount: { kind: 'percent', percent: 10 }, label: '10% off', name: 'Someone else' } })
    const percent = page.getByRole('spinbutton').first()
    await percent.fill('30')
    await percent.blur()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByRole('button', { name: 'Reload' }).click()
    await page.getByText('You both changed the discount: yours are kept. Check them, then save.').waitFor()
    expect(await percent.inputValue()).toBe('30')
    expect(await page.getByLabel('Name').inputValue()).toBe('Someone else')
    expect(sent).toHaveLength(1)
  })

  it('reload says when the promotion ended, was deleted, or can\'t be loaded', async () => {
    const reload = async (id: string, theirs: Options['theirs'], save: string) => {
      const opened = await open(`/admin/promotions/${id}/edit`, { conflictOnce: true, theirs })
      await opened.page.getByLabel('Name').fill('Changed')
      await opened.page.getByRole('button', { name: save }).click()
      await opened.page.getByRole('button', { name: 'Reload' }).waitFor()
      return opened
    }
    const ended = await reload(COFFEE_WEEK.id, { status: 'ended', phase: 'ended', endedAt: new Date().toISOString() }, 'Save changes')
    await ended.page.getByRole('button', { name: 'Reload' }).click()
    await ended.page.getByText('Someone ended this promotion meanwhile.', { exact: false }).waitFor()

    const deleted = await reload(DRAFT.id, 'deleted', 'Save draft')
    await deleted.page.getByRole('button', { name: 'Reload' }).click()
    await deleted.page.getByText('Someone deleted this draft meanwhile.', { exact: false }).waitFor()
    expect(await deleted.page.getByLabel('Name').inputValue()).toBe('Changed')

    const offline = await reload(COFFEE_WEEK.id, { name: 'Theirs' }, 'Save changes')
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/promotions\/promo-1 → 500/)
    offline.api.set({ 'GET /admin/menu/promotions/{id}': () => {
      throw failures.server()
    } })
    await offline.page.getByRole('button', { name: 'Reload' }).click()
    await offline.page.getByText('Couldn\'t load the latest version.', { exact: false }).waitFor()
    // Reload is still there to try again.
    await offline.page.getByRole('button', { name: 'Reload' }).waitFor()
  })

  it('says after a change how many posts still wait, and leads to them', async () => {
    const at = new Date(Date.now() + 2 * 86_400_000).toISOString()
    const waiting = (id: string, over: Partial<MarketingPost> = {}): MarketingPost => ({
      id, promotionId: COFFEE_WEEK.id, channel: { id: 'ch-1', title: 'NUK Cafe News', kind: 'telegram_channel' }, status: 'pending', caption: 'Coffee week: 30% off\n\nOnly this Sunday.', withPoster: true,
      scheduledAt: at, attempts: 0, sentAt: null, url: null, reason: null, createdBy: 'alice', createdAt: new Date(Date.now() - 60_000).toISOString(), version: 1, ...over,
    })
    const { page } = await open(`/admin/promotions/${COFFEE_WEEK.id}/edit`, { posts: [waiting('post-1'), waiting('post-2'), waiting('post-3', { status: 'cancelled' })] })
    const percent = page.getByRole('spinbutton').first()
    await percent.fill('10')
    await percent.blur()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.waitForURL(/\/admin\/promotions\/promo-1$/)
    await page.getByText('2 scheduled posts were written before the last change').waitFor()
    await page.getByRole('button', { name: 'See the posts' }).click()
    const heading = page.getByRole('heading', { name: 'Posts', exact: true })
    await expect.poll(() => heading.evaluate(element => document.activeElement === element)).toBe(true)
    // The whole caption, so it can be checked, and Cancel beside it.
    await page.getByText('Only this Sunday.').first().waitFor()
    await page.getByRole('button', { name: 'Cancel the post to NUK Cafe News' }).first().waitFor()
  })

  /** Fills a new whole-menu promotion of `percent` off. */
  async function fillNew(page: Page, percentOff: string) {
    await page.getByLabel('Name').fill('Weekend')
    await page.getByRole('radio', { name: /Whole menu/ }).click()
    const percent = page.getByRole('spinbutton').first()
    await percent.fill(percentOff)
    await percent.blur()
  }
  const LOST = /POST \/api\/c\/nuk\/admin\/menu\/promotions → 500/

  it('pressing Publish again after a lost reply shows the one promotion it made', async () => {
    allowBrowserProblems(LOST)
    const { page, store, keys } = await open('/admin/promotions/new', { promotions: [], firstCreate: 'reply-lost' })
    await fillNew(page, '20')
    await page.getByRole('button', { name: 'Publish' }).click()
    await page.getByText('It may have been saved', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Publish' }).click()
    await page.waitForURL(/\/admin\/promotions\/promo-9$/)
    expect([...store.keys()]).toEqual(['promo-9'])
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(keys).toEqual([keys[0], keys[0]])
  })

  it('a change after a lost reply is saved on the promotion already made, never as a second one', async () => {
    allowBrowserProblems(LOST)
    const { page, store, sent } = await open('/admin/promotions/new', { promotions: [], firstCreate: 'reply-lost' })
    await fillNew(page, '90')
    await page.getByRole('button', { name: 'Publish' }).click()
    await page.getByText('It may have been saved', { exact: false }).waitFor()
    const percent = page.getByRole('spinbutton').first()
    await percent.fill('9')
    await percent.blur()
    await page.getByRole('button', { name: 'Publish' }).click()
    await page.getByText('Your first try was published').waitFor()
    expect([...store.values()].map(p => p.discount)).toEqual([{ kind: 'percent', percent: 90 }])
    expect(await toast(page, 'Promotion "Weekend" published').count()).toBe(0)
    expect(await percent.inputValue()).toBe('9')

    await page.getByRole('button', { name: 'Save changes' }).click()
    await toast(page, '"Weekend" saved').waitFor()
    expect(sent.at(-1)).toMatchObject({ method: 'PUT', path: 'promo-9', body: { version: 1, discount: { kind: 'percent', percent: 9 } } })
    expect([...store.keys()]).toEqual(['promo-9'])
  })

  it('says so when the promotion of the lost reply was deleted since, and then makes a new one', async () => {
    allowBrowserProblems(LOST, /POST \/api\/c\/nuk\/admin\/menu\/promotions → 404/)
    const { page, store, keys } = await open('/admin/promotions/new', { promotions: [], firstCreate: 'reply-lost' })
    await fillNew(page, '20')
    await page.getByRole('button', { name: 'Save draft' }).click()
    await page.getByText('It may have been saved', { exact: false }).waitFor()
    store.clear()
    await page.getByRole('button', { name: 'Save draft' }).click()
    await page.getByText('Your first try was saved, but it was deleted since. Save again to make a new one.').waitFor()
    await page.getByRole('button', { name: 'Save draft' }).click()
    await page.waitForURL(/\/admin\/promotions\/promo-10$/)
    expect([...store.keys()]).toEqual(['promo-10'])
    expect(keys[2]).not.toBe(keys[0])
  })

  it('a change after a request that never arrived is what gets created', async () => {
    allowBrowserProblems(LOST)
    const { page, store } = await open('/admin/promotions/new', { promotions: [], firstCreate: 'not-received' })
    await fillNew(page, '90')
    await page.getByRole('button', { name: 'Save draft' }).click()
    await page.getByText('It may have been saved', { exact: false }).waitFor()
    const percent = page.getByRole('spinbutton').first()
    await percent.fill('9')
    await percent.blur()
    await page.getByRole('button', { name: 'Publish' }).click()
    await toast(page, 'Promotion "Weekend" published').waitFor()
    expect([...store.values()].map(p => [p.status, p.discount])).toEqual([['published', { kind: 'percent', percent: 9 }]])
  })

  it('deletes a draft from the library after asking', async () => {
    const { page, sent } = await open('/admin/promotions')
    await page.getByRole('button', { name: 'Actions for Tea time' }).click()
    await page.getByRole('menuitem', { name: 'Delete draft' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete draft' }).click()
    await toast(page, 'Draft "Tea time" deleted').waitFor()
    expect(sent).toEqual([{ method: 'DELETE', path: 'promo-3', version: '1', body: null }])
    await expect.poll(() => card(page, 'Tea time').count()).toBe(0)
  })

  describe('choosing items before the menu is there', () => {
    const CHOSEN = promotionOf('promo-5', 'Morning deal', { status: 'draft', phase: 'draft', items: [{ id: LATTE.id, name: 'Latte', status: 'active' }], categories: [{ id: MENU_TEA.id, name: 'Tea', status: 'active' }] })
    const change = (page: Page) => page.getByRole('button', { name: 'Change', exact: true })

    it('a list that failed says so with Retry, and the picker opens only after it, with everything chosen', async () => {
      allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/items\?.* → 500/)
      let down = true
      const { page } = await open('/admin/promotions/promo-5/edit', {
        promotions: [CHOSEN],
        items: () => {
          if (down) throw failures.server()
          return pageOf([LATTE, GREEN], 1, 100)
        },
      })
      await page.getByText('Could not load the menu to choose from').waitFor()
      expect(await change(page).isDisabled()).toBe(true)
      down = false
      await page.getByRole('button', { name: 'Retry' }).click()
      await change(page).click()
      const picker = page.getByRole('dialog', { name: 'Choose what\'s included' })
      await picker.getByRole('button', { name: 'Done' }).click()
      await picker.waitFor({ state: 'hidden' })
      const included = page.getByRole('list', { name: 'Included' })
      await included.getByText('Latte').waitFor()
      await included.getByText('Tea').waitFor()
      expect(await page.getByText('Could not load the menu to choose from').count()).toBe(0)
    })

    it('waits for the categories', async () => {
      const loaded = Promise.withResolvers<undefined>()
      const { page } = await open('/admin/promotions/promo-5/edit', {
        promotions: [CHOSEN],
        categories: async () => {
          await loaded.promise
          return [MENU_COFFEE, MENU_TEA]
        },
      })
      try {
        await change(page).waitFor()
        await page.waitForLoadState('load')
        expect(await change(page).isDisabled()).toBe(true)
      }
      finally {
        loaded.resolve(undefined)
      }
      await change(page).click()
      await page.getByRole('dialog', { name: 'Choose what\'s included' }).getByText('2 items included · 1 whole category').waitFor()
    })
  })

  it('asks before leaving the editor with changes', async () => {
    const { page } = await open('/admin/promotions/new', { promotions: [] })
    await page.getByLabel('Name').fill('Half done')
    await page.getByRole('link', { name: 'Back to promotions' }).click()
    await page.getByText('Discard unsaved changes?').waitFor()
  })

  it('shows a branch added meanwhile: a branch change reaches the editor\'s branches', async () => {
    const { page, api } = await open('/admin/promotions/new', { promotions: [] })
    await page.getByLabel('Name').waitFor()
    // One branch: nothing to choose, so no Branches card.
    expect(await page.getByRole('radiogroup', { name: 'Branches' }).count()).toBe(0)

    // A second branch is saved in another tab of this browser: its invalidate('branches') arrives
    // as the data-changed message (plugins/data-freshness.client.ts).
    api.set({ 'GET /admin/branches/options': () => [RIVERSIDE, AIRPORT] })
    await page.evaluate(() => new BroadcastChannel('nuk-cafe-admin:data-changed').postMessage({ features: ['branches'] }))

    await page.getByRole('radiogroup', { name: 'Branches' }).getByText('Chosen branches').click()
    await page.getByRole('checkbox', { name: 'Airport' }).waitFor()
  })
})
