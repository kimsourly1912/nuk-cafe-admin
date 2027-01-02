import { createPage, url } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { box, button, designOf, designStore, LIST, menuOf, open, openEditor, PAPER_MENU, pickInLayers, saveState, sheet, sideways, SMALL_DESIGN, thing, tool } from './support/menu-designs'
import { allowBrowserProblems } from './support/browser-problems'
import { builtFile } from './support/built-files'
import { ADMIN, failures, mockApi, setupE2e, toast } from './support/mock-api'

await setupE2e()

// Menu Studio (D345): the list, the editor and the switch, against a mocked API. Saving and the files
// are in `menu-studio-files.test.ts`, the server's own rules in `server/features/menu-designs/tests`,
// the layout's in `app/features/menu-designs/tests`.

const WIDTHS = [[390, 844], [768, 1024], [1440, 900]] as const

describe.each(WIDTHS)('at %i pixels', (...size) => {
  it('makes a design from a template, edits it, saves it, and finds it again after a reload', async () => {
    const { page, store } = await open(LIST, designStore(), { size })
    await page.getByText('Make your first menu').waitFor()
    await page.getByTestId('template-board').click()
    const dialog = page.getByRole('dialog', { name: 'New design' })
    await dialog.getByLabel('Name').fill('Wall menu')
    await dialog.getByRole('button', { name: 'Create design' }).click()
    await sheet(page).getByText('Iced latte').waitFor()
    expect(await saveState(page).textContent()).toContain('Saved')
    expect(await sideways(page)).toBe(0)

    await tool(page, 'Text').click()
    await button(page, 'Add a title').click()
    await page.getByLabel('Words').fill('Open every day')
    await sheet(page).getByText('Open every day').waitFor()
    expect(await saveState(page).textContent()).toContain('Unsaved changes')
    await button(page, 'Save').click()
    await saveState(page).getByText('Saved', { exact: true }).waitFor()
    expect(store.saves).toHaveLength(1)
    expect(store.saves[0]!.version).toBe(1)

    await page.reload()
    await sheet(page).getByText('Open every day').waitFor()
    await page.getByRole('link', { name: 'Back to your designs' }).click()
    await page.getByRole('link', { name: 'Wall menu' }).waitFor()
    expect(await sideways(page)).toBe(0)
  })
})

describe('the list', () => {
  it('renames, copies, and deletes after asking', async () => {
    const { page, store } = await open(LIST, designStore([designOf('design-1', 'Wall menu')]))
    const act = async (name: string, action: string) => {
      await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click()
      await page.getByRole('menuitem', { name: action }).click()
    }
    await act('Wall menu', 'Rename')
    await page.getByRole('dialog', { name: 'Rename design' }).getByLabel('Name').fill('Door menu')
    await button(page, 'Save name').click()
    await page.getByRole('link', { name: 'Door menu', exact: true }).waitFor()
    await act('Door menu', 'Copy')
    await page.getByRole('link', { name: 'Door menu copy' }).waitFor()
    await act('Door menu copy', 'Delete')
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /^Delete/ }).click()
    await page.getByRole('link', { name: 'Door menu copy' }).waitFor({ state: 'detached' })
    expect([...store.store.values()].map(design => design.name)).toEqual(['Door menu'])
  })

  it('at 50 designs says so and offers no new one', async () => {
    const { page } = await open(LIST, designStore(Array.from({ length: 50 }, (_, i) => designOf(`design-${i}`, `Menu ${i}`))))
    await page.getByText('the most a cafe can keep').waitFor()
    expect(await button(page, 'New design').isDisabled()).toBe(true)
  })

  it('someone who may only read (a support visit) looks and downloads, and changes nothing', async () => {
    const { page } = await open(LIST, designStore([designOf('design-1', 'Wall menu')]), { handlers: { 'GET /admin/me': () => ({ ...ADMIN, permissions: ['menu:read', 'branch:read'] }) } })
    await page.getByText('Wall menu').waitFor()
    expect(await button(page, 'New design').count()).toBe(0)
    expect(await page.getByRole('button', { name: /^Actions for/ }).count()).toBe(0)
    await page.getByRole('link', { name: 'Wall menu' }).click()
    await saveState(page).getByText('View only').waitFor()
    await sheet(page).getByText('Good morning').click()
    await page.keyboard.press('Delete')
    await sheet(page).getByText('Good morning').waitFor()
    expect(await page.getByTestId('selection-frame').count()).toBe(0)
    expect(await button(page, 'Save').count()).toBe(0)
    expect(await button(page, 'Download').isEnabled()).toBe(true)
  })
})

describe('the canvas', () => {
  it('moves with a guide at the middle, resizes, turns, and undoes each in one step', async () => {
    const { page } = await openEditor()
    const before = await box(page, 't1')
    const canvas = (await sheet(page).boundingBox())!
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
    await page.mouse.down()
    await page.mouse.move(canvas.x + canvas.width / 2 + 3, before.y + before.height / 2 + 30, { steps: 6 })
    await page.getByTestId('guide-x').waitFor()
    await page.mouse.up()
    const moved = await box(page, 't1')
    expect(moved.x + moved.width / 2).toBeCloseTo(canvas.x + canvas.width / 2, 0)
    await expect.poll(() => page.getByTestId('guide-x').count()).toBe(0)

    const drag = async (handle: string, dx: number, dy: number) => {
      const at = (await page.getByTestId('selection-frame').locator(`[data-handle="${handle}"]`).boundingBox())!
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
      await page.mouse.down()
      await page.mouse.move(at.x + at.width / 2 + dx, at.y + at.height / 2 + dy, { steps: 5 })
      await page.mouse.up()
    }
    await drag('size', 40, 25)
    const larger = await box(page, 't1')
    expect(larger.width).toBeGreaterThan(moved.width + 20)
    await drag('turn', 200, 0)
    expect(await page.getByLabel('Turn').first().getAttribute('aria-valuenow') ?? await thing(page, 't1').getAttribute('style')).not.toBe('0')

    for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+z')
    const back = await box(page, 't1')
    expect(back.x).toBeCloseTo(before.x, 0)
    expect(back.width).toBeCloseTo(before.width, 0)
    expect(await button(page, 'Undo').isDisabled()).toBe(true)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    expect((await box(page, 't1')).x).toBeCloseTo(moved.x, 0)
  })

  it('works from the keyboard alone: pick in Layers, arrows, copy, lock, delete', async () => {
    const { page } = await openEditor()
    await tool(page, 'Layers').focus()
    await page.keyboard.press('Enter')
    const layer = page.getByTestId('design-panel').getByRole('button', { name: 'Good morning' }).first()
    await layer.focus()
    await page.keyboard.press('Enter')
    await page.getByTestId('design-canvas').focus()
    const before = await box(page, 't2')
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
    expect((await box(page, 't2')).x).toBeGreaterThan(before.x + 5)
    await page.keyboard.press('ControlOrMeta+d')
    await expect.poll(() => sheet(page).getByText('Good morning').count()).toBe(2)
    await page.keyboard.press('Delete')
    await expect.poll(() => sheet(page).getByText('Good morning').count()).toBe(1)

    await pickInLayers(page, 'Good morning')
    await button(page, 'Lock').focus()
    await page.keyboard.press('Enter')
    const locked = await box(page, 't2')
    await page.getByTestId('design-canvas').focus()
    await page.keyboard.press('ArrowRight')
    expect((await box(page, 't2')).x).toBeCloseTo(locked.x, 1)
  })

  it('a letter typed in a field never deletes or moves the thing', async () => {
    const { page } = await openEditor()
    await pickInLayers(page, 'Good morning')
    const words = page.getByLabel('Words')
    await words.fill('Hi')
    await words.press('Backspace')
    await words.press('ArrowLeft')
    await sheet(page).getByText('H', { exact: true }).waitFor()
    expect(await thing(page, 't2').count()).toBe(1)
  })

  it('on a phone one finger moves the selected thing and scrolls elsewhere', async () => {
    const { page } = await openEditor({ size: [390, 844] })
    expect(await thing(page, 't1').evaluate(element => getComputedStyle(element).touchAction)).not.toBe('none')
    await thing(page, 't1').click()
    await page.getByTestId('selection-frame').waitFor()
    expect(await thing(page, 't1').evaluate(element => getComputedStyle(element).touchAction)).toBe('none')
    const canvas = (await page.getByTestId('design-canvas').boundingBox())!
    const panel = (await page.getByTestId('design-panel').boundingBox())!
    const tools = (await page.getByRole('navigation', { name: 'Tools' }).boundingBox())!
    expect(canvas.y + canvas.height).toBeLessThanOrEqual(panel.y + 1)
    expect(panel.y + panel.height).toBeLessThanOrEqual(tools.y + 1)
    expect(tools.y + tools.height).toBeLessThanOrEqual(845)
  })
})

describe('templates and the menu', () => {
  /** Measured as drawn, in percents of the page's width: every menu block's box, its letters, and what sticks out. */
  const drawn = (page: Page) => sheet(page).evaluate((element) => {
    const area = element.getBoundingClientRect()
    const unit = area.width / 100
    const blocks = [...element.querySelectorAll('[data-thing]')].filter(thing => thing.querySelector('[data-item]'))
    return {
      height: area.height / unit,
      items: blocks.flatMap(block => [...block.querySelectorAll<HTMLElement>('[data-item]')].map(line => line.dataset.item!)),
      blocks: blocks.map((block) => {
        const box = block.getBoundingClientRect()
        const line = block.querySelector('[data-item]')!
        const cut = [...block.querySelectorAll<HTMLElement>('[data-item], [data-item] *')].some(part => part.getBoundingClientRect().right > box.right + 1)
        const names = [...block.querySelectorAll('.row-name, .card-name, .block-title')]
        const text = document.createRange()
        const broken = names.filter((name) => {
          // A word over two lines: the text's first word is taller than one line.
          const node = [...name.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent!.trim())
          if (!node) return false
          const words = [...node.textContent!.matchAll(/[\w$.]+/g)]
          return words.some((word) => {
            text.setStart(node, word.index)
            text.setEnd(node, word.index + word[0].length)
            return text.getClientRects().length > 1
          })
        }).map(name => name.textContent)
        return { broken, left: (box.left - area.left) / unit, right: (box.right - area.left) / unit, top: (box.top - area.top) / unit, bottom: (box.bottom - area.top) / unit, font: Number.parseFloat(getComputedStyle(line).fontSize) / 10, cut }
      }),
    }
  })

  it.each([0, 3, 35, 150])('every template fits %i real items on A4: nothing cut, no blocks over each other, letters of 2 mm or more', async (count) => {
    const { page } = await openEditor({ menu: menuOf(count), design: { design: { ...SMALL_DESIGN, things: [], untouched: true } } })
    for (const template of ['pictures', 'board', 'simple', 'folded', 'classic']) {
      await page.getByTestId('design-panel').getByTestId(`template-${template}`).click()
      await expect.poll(() => page.getByTestId('design-panel').getByTestId(`template-${template}`).getAttribute('aria-pressed')).toBe('true')
      const { height, items, blocks } = await drawn(page)
      expect(new Set(items).size, template).toBe(items.length)
      for (const block of blocks) {
        expect(block.cut, template).toBe(false)
        expect(block.broken, template).toEqual([])
        expect(block.bottom, template).toBeLessThanOrEqual(height + 0.1)
        expect(block.right, template).toBeLessThanOrEqual(100.1)
        // Capitals are 0.7 of the size; folded is on A4 wide.
        expect(block.font / 100 * (template === 'folded' ? 297 : 210) * 0.7, template).toBeGreaterThanOrEqual(1.99)
        for (const other of blocks) {
          if (other !== block && block.left < other.right - 0.1 && other.left < block.right - 0.1) expect(block.bottom <= other.top + 0.1 || other.bottom <= block.top + 0.1, template).toBe(true)
        }
      }
      if (count <= 35) expect(items.length, template).toBe(count)
      else if (items.length < count) await page.getByText(`${count - items.length} items don't fit`).waitFor()
    }
  })

  it('a template on a changed design asks first, and undo brings the design back', async () => {
    const { page } = await openEditor()
    await tool(page, 'Templates').click()
    const simple = page.getByTestId('design-panel').getByTestId('template-simple')
    await simple.click()
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await sheet(page).getByText('Good morning').waitFor()
    await simple.click()
    await confirm.getByRole('button', { name: /template/i }).click()
    await sheet(page).getByText('Good morning').waitFor({ state: 'detached' })
    await sheet(page).getByText('Matcha latte').waitFor()
    await button(page, 'Undo').click()
    await sheet(page).getByText('Good morning').waitFor()
  })

  it('names and prices come from the menu: no field to type them, and no empty box without a photo', async () => {
    const { page } = await openEditor()
    await sheet(page).getByText('$2.50').first().waitFor()
    expect(await thing(page, 't3').locator('img').count()).toBe(2)
    await pickInLayers(page, /Coffee/)
    expect(await page.getByTestId('design-panel').getByRole('textbox').count()).toBe(0)
  })

  it('skips items that left the menu, says how many, and removes them when asked', async () => {
    const menu = { categories: [{ ...PAPER_MENU.categories[0]!, items: PAPER_MENU.categories[0]!.items.slice(0, 1) }] }
    const { page } = await openEditor({ menu })
    await page.getByText('2 items are no longer on your menu').waitFor()
    await sheet(page).getByText('Iced latte').waitFor()
    await button(page, 'Remove from this design').click()
    await page.getByText('no longer on your menu').waitFor({ state: 'detached' })
  })

  it('another size keeps the design, and can be undone', async () => {
    const { page } = await openEditor()
    const ratio = async () => {
      const { width, height } = (await sheet(page).boundingBox())!
      return height / width
    }
    expect(await ratio()).toBeCloseTo(297 / 210, 1)
    await tool(page, 'Design').click()
    await page.getByTestId('design-panel').getByRole('radio', { name: /^Square/ }).or(page.getByTestId('design-panel').getByRole('button', { name: /^Square/ })).first().click()
    await expect.poll(ratio).toBeCloseTo(1, 1)
    await sheet(page).getByText('Good morning').waitFor()
    await button(page, 'Undo').click()
    await expect.poll(ratio).toBeCloseTo(297 / 210, 1)
  })

  it('the page stays light in dark mode', async () => {
    const { page } = await openEditor()
    const colors = () => page.evaluate(() => [document.body, document.querySelector('.menu-page')!].map(element => getComputedStyle(element).backgroundColor))
    const [light, paper] = await colors()
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    const [dark, paperInDark] = await colors()
    expect(dark).not.toBe(light)
    expect(paperInDark).toBe(paper)
  })
})

describe('switched off', () => {
  async function openOff(path: string) {
    const page = await createPage()
    const loaded: string[] = []
    page.on('request', request => void (request.resourceType() === 'script' && loaded.push(new URL(request.url()).pathname)))
    const api = await mockApi(page)
    await page.route(address => address.pathname.startsWith('/c/nuk/admin'), async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace('</body>', '<script>window.__NUXT__.config.public.menuStudio=false</script></body>') })
    })
    await page.goto(url(path), { waitUntil: 'hydration' })
    return { page, api, loaded }
  }

  it('has no link in the sidebar', async () => {
    const { page } = await openOff('/c/nuk/admin')
    await page.getByRole('navigation').first().getByRole('link', { name: 'Promotions' }).waitFor()
    expect(await page.getByRole('link', { name: 'Menu Studio' }).count()).toBe(0)
  })

  it.each([LIST, `${LIST}/design-1`])('%s is not found, and loads nothing of it', async (path) => {
    allowBrowserProblems(/\[NUXT_E1005\]/)
    const { page, api, loaded } = await openOff(path)
    await page.getByRole('heading', { name: 'Page not found' }).waitFor()
    await page.waitForLoadState('networkidle')
    for (const file of ['index', '[id]']) expect(loaded).not.toContain(builtFile(`pages/c/[slug]/admin/menu-studio/${file}.vue`))
    expect(api.calls.filter(call => call.includes('menu-designs') || call.includes('paper'))).toEqual([])
  })
})

it('a copy that fails is a toast, and the list stays', async () => {
  const { page } = await open(LIST, designStore([designOf('design-1', 'Wall menu')]), {
    handlers: {
      'POST /admin/menu-designs/{id}/copy': () => {
        throw failures.conflict('DESIGN_LIMIT', 'A cafe can keep 50 designs.')
      },
    },
  })
  await page.getByRole('button', { name: 'Actions for Wall menu' }).click()
  await page.getByRole('menuitem', { name: 'Copy' }).click()
  await toast(page, /not copied|copy/i).first().waitFor()
})
