import { createPage, url } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'
import type { MenuDesign, MenuDesignContent, MenuDesignSummary, PaperItem, PaperMenu } from '#shared/contracts/menu-designs'
import { failures, lastSegment, mockApi, RIVERSIDE } from './mock-api'
import type { MockHandler } from './mock-api'

// A menu and a cafe's designs, kept as the server keeps them: every write names the version it read.

/** A design names records by real ids, and the page checks its own design before sending it. */
export const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const photo = (id: string): PaperItem['image'] => ({ card: `/media/${id}-card.webp`, detail: `/media/${id}.webp`, detailSmall: null, placeholder: null })
const item = (id: string, name: string, priceMinor: number, large?: number): PaperItem => ({
  id,
  name,
  image: id === ID(2) ? null : photo(id),
  prices: large ? [{ label: 'Small', priceMinor }, { label: 'Large', priceMinor: large }] : [{ label: '', priceMinor }],
})

export const PAPER_MENU: PaperMenu = {
  categories: [
    { id: ID(11), name: 'Coffee', items: [item(ID(1), 'Iced latte', 250, 300), item(ID(2), 'Americano', 200, 250), item(ID(3), 'កាហ្វេទឹកដោះគោទឹកកក', 275, 325)] },
    { id: ID(12), name: 'Tea', items: [item(ID(4), 'Green tea with honey and lemon', 225), item(ID(5), 'Matcha latte', 300)] },
  ],
}

const NAMES = ['Iced latte', 'Americano', 'Cappuccino', 'Brown sugar boba milk tea with extra cheese foam', 'កាហ្វេទឹកដោះគោទឹកកក', 'Matcha latte', 'Caramel macchiato', 'Honey lemon soda', 'Butter croissant', 'Mango smoothie']
/** A menu of `count` items in up to six categories, with long and Khmer names, sizes and photos. */
export function menuOf(count: number): PaperMenu {
  const names = ['Coffee', 'Tea', 'Frappe', 'Soda', 'Bakery', 'Fresh juice and smoothies'].slice(0, Math.ceil(count / 6))
  const items = Array.from({ length: count }, (_, i): PaperItem => ({ ...item(ID(100 + i), NAMES[i % NAMES.length]!, 150 + 25 * (i % 9), i % 3 ? 200 + 25 * (i % 9) : undefined), image: i % 4 === 1 ? null : photo(ID(100 + i)) }))
  return { categories: names.map((name, c) => ({ id: ID(50 + c), name, items: items.filter((_, i) => i % names.length === c) })) }
}

/** A page of one title, one box and the Coffee category. */
export const SMALL_DESIGN: MenuDesignContent = {
  size: 'a4',
  palette: 'coffee',
  background: '#ffffff',
  template: 'classic',
  untouched: false,
  things: [
    { id: 't1', type: 'shape', shape: 'box', x: 10, y: 8, w: 20, h: 10, fill: '2', border: 'none', borderWidth: 0.4, radius: 1, turn: 0, opacity: 1, locked: false },
    { id: 't2', type: 'text', text: 'Good morning', font: 'serif', fontSize: 7, color: '1', align: 'center', bold: false, x: 20, y: 22, w: 60, turn: 0, opacity: 1, locked: false },
    { id: 't3', type: 'menu', categoryId: ID(11), itemIds: [ID(1), ID(2), ID(3)], bestItemIds: [ID(1)], layout: 'list', columns: 1, fontSize: 2.4, titleFont: 'serif', itemFont: 'plain', titleColor: '1', nameColor: '1', priceColor: '1', showTitle: true, showPhotos: true, showSizes: true, showDots: true, x: 10, y: 45, w: 80, turn: 0, opacity: 1, locked: false },
  ],
}

export function designOf(id: string, name: string, over: Partial<MenuDesign> = {}): MenuDesign {
  const design = over.design ?? SMALL_DESIGN
  return { id, name, branchId: RIVERSIDE.id, branchName: RIVERSIDE.name, size: design.size, palette: design.palette, template: design.template, version: 1, createdAt: '2027-01-01T03:00:00.000Z', updatedAt: '2027-01-01T03:00:00.000Z', design, ...over }
}

interface DesignWrite { name?: string, branchId?: string, design?: MenuDesignContent, version?: number }

export function designStore(designs: MenuDesign[] = [], menu: PaperMenu = PAPER_MENU) {
  const store = new Map(designs.map(design => [design.id, design]))
  const saves: DesignWrite[] = []
  let made = 100
  const summary = ({ design: _content, ...rest }: MenuDesign): MenuDesignSummary => rest
  const find = (id: string) => {
    const found = store.get(id)
    if (!found) throw failures.notFound('The design was not found. It may have been deleted.')
    return found
  }
  const current = (id: string, version: unknown) => {
    const found = find(id)
    if (found.version !== Number(version)) throw failures.conflict('VERSION_CONFLICT', 'This design was changed by someone else.')
    return found
  }
  const keep = (design: MenuDesign) => {
    store.set(design.id, design)
    return design
  }
  const fromBody = (body: DesignWrite) => designOf(`design-${made++}`, body.name!, { branchId: body.branchId, design: body.design })
  const idBefore = (url: URL) => url.pathname.split('/').at(-2)!

  const handlers: Record<string, MockHandler> = {
    'GET /admin/branches/options': () => [RIVERSIDE],
    'GET /admin/branches/{id}': () => ({ id: RIVERSIDE.id, name: RIVERSIDE.name, timezone: 'Asia/Phnom_Penh', timezoneLocked: false, address: 'Riverside, Phnom Penh', phone: null, latitude: null, longitude: null, status: 'active', hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1200 })), openNow: true, today: 1, version: 1 }),
    'GET /admin/menu/paper': () => menu,
    'GET /admin/menu-designs': () => [...store.values()].reverse().map(summary),
    'GET /admin/menu-designs/{id}': ({ url }) => find(lastSegment(url)),
    'POST /admin/menu-designs': ({ body }) => keep(fromBody(body as DesignWrite)),
    'PUT /admin/menu-designs/{id}': ({ url, body }) => {
      const input = body as DesignWrite
      saves.push(input)
      const found = current(lastSegment(url), input.version)
      const design = input.design!
      return summary(keep({ ...found, design, size: design.size, palette: design.palette, template: design.template, branchId: input.branchId!, version: found.version + 1 }))
    },
    'PUT /admin/menu-designs/{id}/name': ({ url, body }) => {
      const input = body as DesignWrite
      const found = current(idBefore(url), input.version)
      return summary(keep({ ...found, name: input.name!, version: found.version + 1 }))
    },
    'POST /admin/menu-designs/{id}/copy': ({ url, body }) => {
      const input = body as DesignWrite
      return summary(keep({ ...current(idBefore(url), input.version), id: `design-${made++}`, name: input.name!, version: 1 }))
    },
    'DELETE /admin/menu-designs/{id}': ({ url }) => {
      store.delete(current(lastSegment(url), url.searchParams.get('version')).id)
      return null
    },
  }
  return { handlers, saves, store, keep }
}

export const sheet = (page: Page) => page.getByTestId('design-sheet')
export const thing = (page: Page, id: string) => sheet(page).locator(`[data-thing="${id}"]`)
export const saveState = (page: Page) => page.getByTestId('save-state')

/** A picture and a screenshot of the same page, both 400 pixels wide: how much they differ, and where each has ink. */
export async function compared(page: Page, file: Buffer, type: string, screen: Buffer) {
  return page.evaluate(async ([ours, mime, shown]) => {
    const pixels = async (base64: string, as: string) => {
      const bytes = Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: as }))
      const canvas = document.createElement('canvas')
      canvas.width = 400
      canvas.height = Math.round(400 * bitmap.height / bitmap.width)
      const context = canvas.getContext('2d')!
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      return { width: bitmap.width, height: bitmap.height, rows: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data }
    }
    const [a, b] = [await pixels(ours!, mime!), await pixels(shown!, 'image/png')]
    /** The box around everything that isn't the corner's color. */
    const ink = ({ data, rows }: typeof a) => {
      const box = [400, rows, 0, 0]
      for (let y = 3; y < rows - 3; y++) {
        for (let x = 3; x < 397; x++) {
          const at = (y * 400 + x) * 4
          const corner = (3 * 400 + 3) * 4
          if (Math.abs(data[at]! - data[corner]!) + Math.abs(data[at + 1]! - data[corner + 1]!) + Math.abs(data[at + 2]! - data[corner + 2]!) < 90) continue
          box[0] = Math.min(box[0]!, x)
          box[1] = Math.min(box[1]!, y)
          box[2] = Math.max(box[2]!, x)
          box[3] = Math.max(box[3]!, y)
        }
      }
      return box
    }
    /** How much of it is the test photo's green. */
    const green = ({ data }: typeof a) => data.reduce((sum, _, at) => sum + Number(at % 4 === 0 && data[at]! < 60 && data[at + 1]! > 130 && data[at + 2]! < 100), 0)
    // A pixel counts as different when none of the screen's pixels around it is like it: a page that
    // starts half a pixel further isn't another page.
    let different = 0
    const rows = Math.min(a.rows, b.rows)
    const apart = (at: number, other: number) => Math.abs(a.data[at]! - b.data[other]!) + Math.abs(a.data[at + 1]! - b.data[other + 1]!) + Math.abs(a.data[at + 2]! - b.data[other + 2]!)
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < 399; x++) {
        const at = (y * 400 + x) * 4
        if (![-1, 0, 1].some(down => [-1, 0, 1].some(right => apart(at, at + (down * 400 + right) * 4) < 90))) different++
      }
    }
    return { width: a.width, height: a.height, rows: [a.rows, b.rows], ink: [ink(a), ink(b)], photos: [green(a), green(b)], different: different / (rows * 400) }
  }, [file.toString('base64'), type, screen.toString('base64')])
}

// --- The browser ---

/** A photo that shows on white paper: green all over. */
async function showPhotos(page: Page) {
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 480 })
    const context = canvas.getContext('2d')!
    context.fillStyle = '#00a040'
    context.fillRect(0, 0, 480, 480)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  await page.route('**/media/**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(picture, 'base64') }))
}

export const LIST = '/c/nuk/admin/menu-studio'

export async function open(path: string, store = designStore(), options: { size?: readonly [number, number], deviceScaleFactor?: number, handlers?: Record<string, MockHandler> } = {}) {
  const page = await createPage(undefined, { deviceScaleFactor: options.deviceScaleFactor })
  const [width, height] = options.size ?? [1440, 900]
  await page.setViewportSize({ width, height })
  const api = await mockApi(page, { ...store.handlers, ...options.handlers })
  await showPhotos(page)
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api, store }
}
export async function openEditor(options: Parameters<typeof open>[2] & { design?: Parameters<typeof designOf>[2], menu?: typeof PAPER_MENU } = {}) {
  const opened = await open(`${LIST}/design-1`, designStore([designOf('design-1', 'Wall menu', options.design)], options.menu), options)
  await sheet(opened.page).waitFor()
  return opened
}
export const tool = (page: Page, name: string) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name })
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const pickInLayers = async (page: Page, name: string | RegExp) => {
  await tool(page, 'Layers').click()
  await page.getByTestId('design-panel').getByRole('button', { name }).first().click()
}
export const box = async (page: Page, id: string) => (await thing(page, id).boundingBox())!
export const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
