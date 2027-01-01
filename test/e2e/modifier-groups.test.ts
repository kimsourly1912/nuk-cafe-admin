import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { Modifier, ModifierGroup } from '../../shared/contracts/menu-modifiers'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { failures, MockFailure, mockApi, setupE2e, toast, toastAction } from './support/mock-api'

await setupE2e()

const STAMP = '2026-09-28T00:00:00.000Z'
const addOn = (id: string, name: string, priceDeltaMinor: number, overrides: Partial<Modifier> = {}): Modifier =>
  ({ id, name, priceDeltaMinor, isDefault: false, sortOrder: 1, status: 'active', deleteBlocker: null, ...overrides })

function groupOf(id: string, name: string, modifiers: Modifier[], overrides: Partial<ModifierGroup> = {}): ModifierGroup {
  return { id, name, minSelect: 0, maxSelect: null, status: 'active', modifiers, itemCount: 0, version: 1, createdAt: STAMP, updatedAt: STAMP, deleteBlocker: null, ...overrides }
}

const MILK = groupOf('grp-1', 'Milk choices', [addOn('mod-1', 'Whole milk', 0, { isDefault: true }), addOn('mod-2', 'Oat milk', 50), addOn('mod-3', 'Almond milk', 75), addOn('mod-9', 'Soy milk', 50, { status: 'archived' })], { minSelect: 1, maxSelect: 1, itemCount: 18 })
const SYRUPS = groupOf('grp-2', 'Syrups', ['Vanilla', 'Caramel', 'Hazelnut', 'Mocha', 'Honey', 'Maple'].map((name, i) => addOn(`syr-${i}`, name, 50)), { maxSelect: 3, itemCount: 1 })
const OLD = groupOf('grp-3', 'Seasonal extras', [addOn('mod-5', 'Gingerbread crumb', 75)], { status: 'archived', version: 2 })

/** Groups as the server last answered them (`answering` writes here), so refetches see changes. */
const latest = new Map<string, ModifierGroup>()
const current = (group: ModifierGroup) => latest.get(group.id) ?? group

/** The add-on library and group pages' server: groups by id, the items that offer a group. */
function backend(groups: ModifierGroup[] = [MILK, SYRUPS, OLD], extra: Record<string, MockHandler> = {}): Record<string, MockHandler> {
  latest.clear()
  return {
    'GET /admin/menu/modifier-groups': () => groups.map(current),
    'GET /admin/menu/modifier-groups/{id}': ({ url }) => {
      const group = groups.map(current).find(g => g.id === url.pathname.split('/').pop())
      if (!group) throw failures.notFound('This add-on group was not found.')
      return group
    },
    ...extra,
  }
}

async function open(handlers: Record<string, MockHandler> = backend(), path = '/c/nuk/admin/add-ons', width?: number) {
  const page = await createPage()
  if (width) await page.setViewportSize({ width, height: 844 })
  const api = await mockApi(page, handlers)
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api }
}

/** A group's page, loaded. */
async function openGroup(handlers: Record<string, MockHandler> = backend(), id = 'grp-1', width?: number) {
  const opened = await open(handlers, `/c/nuk/admin/add-ons/${id}`, width)
  await opened.page.getByRole('heading', { level: 2 }).first().waitFor()
  return opened
}

const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true })
const writes = (calls: string[]) => calls.filter(c => !c.startsWith('GET'))
const row = (page: Page, name: string) => page.getByRole('list', { name: 'Active add-ons' }).getByRole('listitem', { name, exact: true })
const rowsShown = (page: Page) => page.getByRole('list', { name: 'Active add-ons' }).getByRole('listitem').evaluateAll(items => items.map(i => i.getAttribute('aria-label')))
const orderShown = (page: Page) => page.getByRole('list', { name: 'Add-ons in order' }).getByRole('listitem').evaluateAll(items => items.map(i => i.getAttribute('aria-label')))
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))

/** A handler that records bodies and answers with the group moved to the next version. */
function answering(group: ModifierGroup, change: (group: ModifierGroup, body: Record<string, unknown>) => Partial<ModifierGroup> = () => ({})) {
  const bodies: Record<string, unknown>[] = []
  let current = group
  const handler = ({ body }: { body: unknown }) => {
    bodies.push(body as Record<string, unknown>)
    current = { ...current, ...change(current, body as Record<string, unknown>), version: current.version + 1 }
    latest.set(current.id, current)
    return current
  }
  return { bodies, handler }
}

describe('deleting permanently (D200)', () => {
  it('deletes an unused archived group after asking, from the version read, and the card goes', async () => {
    const groups = [MILK, SYRUPS, OLD]
    const bodies: unknown[] = []
    const { page } = await open(backend(groups, {
      'DELETE /admin/menu/modifier-groups/{id}': ({ url: u, body }) => {
        bodies.push({ id: u.pathname.split('/').pop(), version: u.searchParams.get('version'), body })
        groups.splice(groups.indexOf(OLD), 1)
        return null
      },
    }))
    await page.getByRole('tab', { name: /Archived/ }).click()
    await page.getByRole('button', { name: 'Actions for Seasonal extras' }).click()
    await page.getByRole('menuitem', { name: 'Delete permanently' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete “Seasonal extras” permanently?' })
    await dialog.getByText('No menu item offers it or prices its add-ons.', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'Delete permanently' }).click()
    await toast(page, 'Add-on group "Seasonal extras" deleted').waitFor()
    await card(page, 'Seasonal extras').waitFor({ state: 'detached' })
    expect(bodies).toEqual([{ id: OLD.id, version: '2', body: null }])
  })

  it('says why an archived group items still use can\'t go', async () => {
    const USED = groupOf('grp-7', 'Old toppings', [addOn('mod-20', 'Foam', 0)], { status: 'archived', deleteBlocker: 'items' })
    const { page } = await open(backend([MILK, USED]))
    await page.getByRole('tab', { name: /Archived/ }).click()
    await page.getByRole('button', { name: 'Actions for Old toppings' }).click()
    const action = page.getByRole('menuitem', { name: 'Delete permanently' })
    expect(await action.getAttribute('aria-disabled')).toBe('true')
    await action.getByText('Menu items still use it (archived ones too)').waitFor()
  })

  it('deletes an unused archived add-on on the group page with the group\'s version, and keeps a priced one', async () => {
    const GROUP = groupOf('grp-8', 'Milk', [addOn('mod-30', 'Whole', 0), addOn('mod-31', 'Rice', 40, { status: 'archived' }), addOn('mod-32', 'Hemp', 60, { status: 'archived', deleteBlocker: 'items' })], { version: 5 })
    const answer = answering(GROUP, group => ({ modifiers: group.modifiers.filter(m => m.id !== 'mod-31') }))
    const { page } = await openGroup(backend([GROUP], { 'DELETE /admin/menu/modifier-groups/{id}/modifiers/{id}': request => answer.handler({ ...request, body: { version: request.url.searchParams.get('version'), body: request.body } }) }), 'grp-8')
    await page.getByRole('button', { name: 'Archived add-ons (2)' }).click()
    expect(await page.getByRole('button', { name: 'Delete Hemp permanently' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Delete Rice permanently' }).click()
    await page.getByRole('dialog', { name: 'Delete “Rice” permanently?' }).getByRole('button', { name: 'Delete permanently' }).click()
    await toast(page, '"Rice" deleted').waitFor()
    await page.getByRole('button', { name: 'Archived add-ons (1)' }).waitFor()
    expect(answer.bodies).toEqual([{ version: '5', body: null }])
  })
})

describe('add-ons library', () => {
  it('shows each group\'s rule, add-on rows with prices, preselection and usage', async () => {
    const { page } = await open()
    const milk = card(page, 'Milk choices')
    await milk.getByText('Required', { exact: true }).waitFor()
    await milk.getByText('Choose exactly 1').waitFor()
    await milk.getByText('Offered by 18 menu items').waitFor()
    const rows = await milk.getByRole('list', { name: 'Add-ons in Milk choices' }).getByRole('listitem').allInnerTexts()
    expect(rows.map(r => r.replace(/\s+/g, ' ').trim())).toEqual(['Whole milk Preselected Free', 'Oat milk +$0.50', 'Almond milk +$0.75'])
    await card(page, 'Syrups').getByText('Optional', { exact: true }).waitFor()
    await card(page, 'Syrups').getByText('Up to 3').waitFor()
    await card(page, 'Syrups').getByText('Offered by 1 menu item').waitFor()
    // Active is the default view.
    expect(await card(page, 'Seasonal extras').count()).toBe(0)
    await page.getByRole('tab', { name: /Archived/ }).click()
    await card(page, 'Seasonal extras').getByText('Archived', { exact: true }).waitFor()
    await card(page, 'Seasonal extras').getByRole('link', { name: 'View Seasonal extras' }).waitFor()
    expect(await page.getByRole('checkbox').count()).toBe(0)
  })

  it('searches group names and add-on names, and says which add-ons matched', async () => {
    const { page } = await open()
    const search = page.getByPlaceholder('Search groups or add-ons…')
    await search.fill('oat')
    await card(page, 'Milk choices').getByText('Matches: Oat milk').waitFor()
    expect(await card(page, 'Syrups').count()).toBe(0)
    await expect.poll(() => page.getByRole('tab', { name: /All/ }).innerText()).toContain('1')
    await search.fill('syr')
    await card(page, 'Syrups').waitFor()
    expect(await card(page, 'Syrups').getByText(/Matches/).count()).toBe(0)
    await expect.poll(() => page.url()).toContain('search=syr')
    // Archived add-ons don't match.
    await search.fill('soy')
    await page.getByText('No add-on groups match your filters').waitFor()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await card(page, 'Milk choices').waitFor()
  })

  it('previews 4 add-ons on wide screens and 3 on phones, then "+N more"', async () => {
    const { page } = await open(backend([SYRUPS]))
    const shown = () => card(page, 'Syrups').getByRole('listitem').filter({ visible: true }).count()
    await expect.poll(shown).toBe(4)
    await card(page, 'Syrups').getByText('+2 more').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(shown).toBe(3)
    await card(page, 'Syrups').getByText('+3 more').waitFor()
  })

  it('counts rows by the card\'s width, not the screen\'s (D88)', async () => {
    const { page } = await open(backend([SYRUPS]))
    const shown = () => card(page, 'Syrups').getByRole('listitem').filter({ visible: true }).count()
    // Two columns from lg: at 1024px a card is narrow, so it shows the phone count
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(shown).toBe(3)
    await card(page, 'Syrups').getByText('+3 more').waitFor()
    // One column below lg: at 768px the card is wide again
    await page.setViewportSize({ width: 768, height: 1024 })
    await expect.poll(shown).toBe(4)
    await card(page, 'Syrups').getByText('+2 more').waitFor()
  })

  it('offers only Archive (or Restore) in the card menu, never Delete; archiving a group items offer says how many lose it, then offers Undo (D65, D152)', async () => {
    const archive = answering(MILK, () => ({ status: 'archived' }))
    const restore = answering(OLD, () => ({ status: 'active' }))
    const undo = answering({ ...MILK, status: 'archived', version: 2 }, () => ({ status: 'active' }))
    const { page } = await open(backend(undefined, {
      'POST /admin/menu/modifier-groups/{id}/archive': archive.handler,
      'POST /admin/menu/modifier-groups/{id}/restore': request => (request.url.pathname.includes(MILK.id) ? undo.handler(request) : restore.handler(request)),
    }))
    await page.getByRole('button', { name: 'Actions for Milk choices' }).click()
    expect(await page.getByRole('menuitem').allInnerTexts()).toEqual(['Archive'])
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await ask.getByText('18 menu items lose this choice: customers can\'t pick from it anymore. Restoring the group brings it back.').waitFor()
    expect(archive.bodies).toEqual([])
    await ask.getByRole('button', { name: 'Archive group' }).click()
    await toastAction(page, 'Add-on group "Milk choices" archived', 'Undo').click()
    await toast(page, 'Add-on group "Milk choices" restored').waitFor()
    expect(archive.bodies).toEqual([{ version: 1 }])
    expect(undo.bodies).toEqual([{ version: 2 }])

    await page.getByRole('tab', { name: /Archived/ }).click()
    await page.getByRole('button', { name: 'Actions for Seasonal extras' }).click()
    expect(await page.getByRole('menuitem').allInnerTexts()).toEqual(['Restore', 'Delete permanently'])
    await page.getByRole('menuitem', { name: 'Restore' }).click()
    await toast(page, 'Add-on group "Seasonal extras" restored').waitFor()
    expect(await page.getByText('Delete', { exact: true }).count()).toBe(0)
  })

  it('archives a group no item offers at once, with Undo and no question (D152)', async () => {
    const UNUSED = groupOf('grp-9', 'Toppings', [addOn('mod-40', 'Foam', 0)])
    const archive = answering(UNUSED, () => ({ status: 'archived' }))
    const { page } = await open(backend([UNUSED], { 'POST /admin/menu/modifier-groups/{id}/archive': archive.handler }))
    await page.getByRole('button', { name: 'Actions for Toppings' }).click()
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    await toastAction(page, 'Add-on group "Toppings" archived', 'Undo').waitFor()
    expect(archive.bodies).toEqual([{ version: 1 }])
  })

  it('says when every group is archived, and shows them on request', async () => {
    const { page } = await open(backend([OLD]))
    await page.getByText('Every add-on group is archived').waitFor()
    await page.getByRole('button', { name: 'Show archived' }).click()
    await card(page, 'Seasonal extras').waitFor()
  })

  it('shows a load error with Retry', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/modifier-groups\?status=all → 500/)
    let fail = true
    const { page } = await open(backend(undefined, {
      'GET /admin/menu/modifier-groups': () => {
        if (fail) {
          fail = false
          throw failures.server()
        }
        return [MILK]
      },
    }))
    await page.getByText('Could not load add-on groups').waitFor()
    await page.getByRole('button', { name: 'Retry' }).click()
    await card(page, 'Milk choices').waitFor()
  })

  it('opens a group on its own page, and Back returns to the library', async () => {
    const { page } = await open()
    await card(page, 'Milk choices').getByRole('link', { name: 'Manage Milk choices' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/add-ons/grp-1')
    await page.getByRole('heading', { level: 2, name: 'Milk choices' }).waitFor()
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Add-ons' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/add-ons')
  })
})

describe('new add-on group', () => {
  it('creates a group with its rules and add-ons, prices in cents, then opens its page', async () => {
    const created: unknown[] = []
    const syrups = groupOf('grp-9', 'Syrups', [addOn('mod-91', 'Vanilla', 60, { isDefault: true }), addOn('mod-92', 'Caramel', 60)], { maxSelect: 2 })
    const { page } = await open(backend([syrups], {
      'GET /admin/menu/modifier-groups': () => (created.length ? [syrups] : []),
      'POST /admin/menu/modifier-groups': ({ body }) => {
        created.push(body)
        return syrups
      },
    }))
    await page.getByRole('button', { name: 'New add-on group' }).first().click()
    const form = page.getByRole('dialog')
    await form.getByLabel('Name', { exact: true }).fill('Syrups')
    await form.getByLabel('No limit').click()
    await form.getByRole('spinbutton', { name: 'At most' }).fill('2')
    await form.getByRole('spinbutton', { name: 'At most' }).blur()
    await form.getByLabel('Add-on 1', { exact: true }).fill('Vanilla')
    await form.getByRole('spinbutton', { name: 'Price of add-on 1' }).fill('0.6')
    await form.getByRole('spinbutton', { name: 'Price of add-on 1' }).blur()
    await form.getByLabel('Add-on 2', { exact: true }).fill('Caramel')
    await form.getByRole('spinbutton', { name: 'Price of add-on 2' }).fill('0.6')
    await form.getByRole('spinbutton', { name: 'Price of add-on 2' }).blur()
    await form.getByLabel('Pre-select add-on 1').check()
    await form.getByText('Optional · up to 2').waitFor()
    await form.getByRole('button', { name: 'Create' }).click()
    await toast(page, 'Add-on group "Syrups" created').waitFor()
    expect(created).toEqual([{
      name: 'Syrups',
      minSelect: 0,
      maxSelect: 2,
      modifiers: [{ name: 'Vanilla', priceDeltaMinor: 60, isDefault: true }, { name: 'Caramel', priceDeltaMinor: 60, isDefault: false }],
    }])
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/add-ons/grp-9')
    await page.getByRole('heading', { level: 2, name: 'Syrups' }).waitFor()
  })

  it('ticks the Pre-selected box whose label was clicked, not the first one', async () => {
    const { page } = await open(backend([]))
    await page.getByRole('button', { name: 'New add-on group' }).first().click()
    const form = page.getByRole('dialog')
    await form.getByRole('button', { name: 'Add another' }).click()
    // The visible label, as a person clicks it (each checkbox once took the Add-ons field's id).
    await form.getByText('Pre-selected', { exact: true }).nth(1).click()
    await expect.poll(() => form.getByLabel('Pre-select add-on 2').isChecked()).toBe(true)
    expect(await form.getByLabel('Pre-select add-on 1').isChecked()).toBe(false)
  })

  it('clears an error as soon as it\'s fixed, and keeps Pre-selected out of the add-ons\' errors (D166)', async () => {
    const { page } = await open(backend([]))
    await page.getByRole('button', { name: 'New add-on group' }).first().click()
    const form = page.getByRole('dialog')
    const duplicate = form.getByText('Each add-on can be listed only once')

    await form.getByLabel('Add-on 1', { exact: true }).fill('Milk')
    await form.getByLabel('Add-on 2', { exact: true }).fill('Milk')
    await form.getByLabel('Add-on 2', { exact: true }).blur()
    await form.getByRole('button', { name: 'Create' }).click()
    await duplicate.waitFor({ timeout: 5000 })
    // The add-ons' error doesn't paint the Pre-selected boxes red.
    for (const n of [1, 2]) expect(await form.getByLabel(`Pre-select add-on ${n}`).getAttribute('class') ?? '').not.toMatch(/error/)

    await form.getByLabel('Add-on 2', { exact: true }).fill('Oat milk')
    await duplicate.waitFor({ state: 'hidden', timeout: 5000 })

    // The rule's error on At most leaves when At least is lowered (the rule runs once the name is valid).
    await form.getByLabel('Name', { exact: true }).fill('Milk')
    await form.getByLabel('No limit').click()
    await form.getByRole('spinbutton', { name: 'At least' }).fill('2')
    await form.getByRole('spinbutton', { name: 'At least' }).blur()
    // Unticking No limit set At most to 1 already: change it, so the field is checked.
    const atMost = form.getByRole('spinbutton', { name: 'At most' })
    for (const value of ['3', '1']) {
      await atMost.fill(value)
      await atMost.blur()
      // Reka's number field resets the input to its value one frame after `change`; typing again
      // within that frame (only a test is that fast) is overwritten, so wait for it.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
      expect(await atMost.getAttribute('aria-valuenow')).toBe(value)
    }
    const tooFew = form.getByText(/less than the minimum/)
    await tooFew.waitFor({ timeout: 5000 })
    await form.getByRole('spinbutton', { name: 'At least' }).fill('1')
    await form.getByRole('spinbutton', { name: 'At least' }).blur()
    await tooFew.waitFor({ state: 'hidden', timeout: 5000 })
  })

  it('refuses rules the add-ons can\'t meet, with the server\'s own message, before sending', async () => {
    const { page, api } = await open(backend([]))
    await page.getByRole('button', { name: 'New add-on group' }).first().click()
    const form = page.getByRole('dialog')
    await form.getByLabel('Name', { exact: true }).fill('Milk')
    await form.getByLabel('Add-on 1', { exact: true }).fill('Whole')
    await form.getByLabel('Add-on 2', { exact: true }).fill('Oat')
    await form.getByRole('spinbutton', { name: 'At least' }).fill('3')
    await form.getByRole('spinbutton', { name: 'At least' }).blur()
    await form.getByRole('button', { name: 'Create' }).click()
    await form.getByText('Customers must choose 3, but only 2 add-ons are active.').waitFor()
    expect(writes(api.calls)).toEqual([])
  })
})

describe('add-on group page', () => {
  it('shows the group, its add-ons in a table', async () => {
    const { page } = await openGroup()
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByText('Milk choices').waitFor()
    await page.getByText('Required · choose exactly 1').first().waitFor()
    await page.getByText('3 active add-ons').waitFor()
    expect(await rowsShown(page)).toEqual(['Whole milk', 'Oat milk', 'Almond milk'])
    expect(await row(page, 'Whole milk').getByRole('checkbox').isChecked()).toBe(true)
    await page.getByText('Default prices can be overridden on individual menu items.').waitFor()
    // Settings: derived rule, status, last updated.
    await page.getByText('Customers must choose exactly 1. Menu items can override these rules.').waitFor()
    await page.getByText('Last updated 28 Sep 2026').waitFor()
    expect(await page.getByRole('button', { name: 'Save changes' }).isDisabled()).toBe(true)
  })

  it('adds and edits add-ons in one dialog, checking names and prices before sending', async () => {
    const add = answering(MILK, (group, body) => ({ modifiers: [...group.modifiers, addOn('mod-10', String(body.name), Number(body.priceDeltaMinor))] }))
    const edit = answering(MILK, group => ({ modifiers: group.modifiers.map(m => (m.id === 'mod-2' ? { ...m, name: 'Oat', priceDeltaMinor: 60 } : m)) }))
    const { page, api } = await openGroup(backend(undefined, {
      'POST /admin/menu/modifier-groups/{id}/modifiers': add.handler,
      'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': edit.handler,
    }))
    await page.getByRole('button', { name: 'Add add-on' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add add-on' })
    await dialog.getByLabel('Name').fill('oat milk')
    await dialog.getByRole('spinbutton', { name: 'Default price' }).fill('150')
    await dialog.getByRole('spinbutton', { name: 'Default price' }).blur()
    await dialog.getByRole('button', { name: 'Add add-on' }).click()
    await dialog.getByText('Already used in this group').waitFor()
    await dialog.getByText('At most $100').waitFor()
    expect(writes(api.calls)).toEqual([])
    // An archived add-on's name is free; pre-selecting a second one breaks "exactly 1".
    await dialog.getByLabel('Name').fill('Soy milk')
    await dialog.getByRole('spinbutton', { name: 'Default price' }).fill('0.5')
    await dialog.getByRole('spinbutton', { name: 'Default price' }).blur()
    await dialog.getByLabel('Preselected').check()
    await dialog.getByText('2 add-ons are pre-selected, but customers may choose at most 1.').waitFor()
    await dialog.getByLabel('Preselected').uncheck()
    await dialog.getByRole('button', { name: 'Add add-on' }).click()
    await toast(page, '"Soy milk" added').waitFor()
    expect(add.bodies).toEqual([{ version: 1, name: 'Soy milk', priceDeltaMinor: 50, isDefault: false }])
    await row(page, 'Soy milk').waitFor()

    await row(page, 'Oat milk').getByRole('button', { name: 'Oat milk', exact: true }).click()
    const editDialog = page.getByRole('dialog', { name: 'Edit add-on' })
    expect(await editDialog.getByLabel('Name').inputValue()).toBe('Oat milk')
    await editDialog.getByLabel('Name').fill('Oat')
    await editDialog.getByRole('spinbutton', { name: 'Default price' }).fill('0.6')
    await editDialog.getByRole('spinbutton', { name: 'Default price' }).blur()
    await editDialog.getByRole('button', { name: 'Save' }).click()
    await toast(page, '"Oat" saved').waitFor()
    expect(edit.bodies).toEqual([{ version: 2, name: 'Oat', priceDeltaMinor: 60, isDefault: false }])
  })

  it('keeps the dialog open with the server\'s field error, input kept', async () => {
    const { page } = await openGroup(backend(undefined, {
      'POST /admin/menu/modifier-groups/{id}/modifiers': () => {
        throw new MockFailure(409, 'MODIFIER_NAME_TAKEN', 'This group already has an add-on named "Rice milk".', { name: ['Already used in this group'] })
      },
    }))
    await page.getByRole('button', { name: 'Add add-on' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add add-on' })
    await dialog.getByLabel('Name').fill('Rice milk')
    await dialog.getByRole('button', { name: 'Add add-on' }).click()
    await dialog.getByText('Already used in this group').waitFor()
    expect(await dialog.getByLabel('Name').inputValue()).toBe('Rice milk')
  })

  describe('someone else changed the group while the add-on form was open', () => {
    /** The group page with a server that refuses any version but the latest; `change` is the colleague's save. */
    async function shared() {
      const bodies: Record<string, unknown>[] = []
      const save = ({ body }: { body: unknown }) => {
        const input = body as Record<string, unknown>
        bodies.push(input)
        const now = current(MILK)
        if (input.version !== now.version) throw failures.conflict('VERSION_CONFLICT', 'This add-on group was changed by someone else. Reload it and try again.')
        const next = { ...now, version: now.version + 1 }
        latest.set(now.id, next)
        return next
      }
      const { page } = await openGroup(backend(undefined, {
        'POST /admin/menu/modifier-groups/{id}/modifiers': save,
        'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': save,
      }))
      const change = (edit: (modifiers: Modifier[]) => Modifier[], group: Partial<ModifierGroup> = {}) =>
        latest.set(MILK.id, { ...MILK, ...group, version: 2, modifiers: edit(MILK.modifiers) })
      const openOat = async () => {
        await row(page, 'Oat milk').getByRole('button', { name: 'Oat milk', exact: true }).click()
        return page.getByRole('dialog', { name: 'Edit add-on' })
      }
      return { page, bodies, change, openOat }
    }
    const oat = (changes: Partial<Modifier>) => (modifiers: Modifier[]) => modifiers.map(m => (m.id === 'mod-2' ? { ...m, ...changes } : m))

    it('a new add-on: Reload keeps the input, and it can be added', async () => {
      const { page, bodies, change } = await shared()
      await page.getByRole('button', { name: 'Add add-on' }).click()
      const dialog = page.getByRole('dialog', { name: 'Add add-on' })
      await dialog.getByLabel('Name').fill('Rice milk')
      change(modifiers => [...modifiers, addOn('mod-11', 'Pea milk', 40)])
      await dialog.getByRole('button', { name: 'Add add-on' }).click()
      await dialog.getByText('Someone else changed this add-on group').waitFor()
      expect(await dialog.getByRole('button', { name: 'Add add-on' }).isDisabled()).toBe(true)
      await dialog.getByRole('button', { name: 'Reload' }).click()
      await dialog.getByText('What you typed is still here.', { exact: false }).waitFor()
      expect(await dialog.getByLabel('Name').inputValue()).toBe('Rice milk')
      await dialog.getByRole('button', { name: 'Add add-on' }).click()
      await toast(page, '"Rice milk" added').waitFor()
      expect(bodies.map(body => body.version)).toEqual([1, 2])
      await row(page, 'Pea milk').waitFor()
    })

    it('an edited one: their price comes in, this name stays; both changing the name is said', async () => {
      const { page, bodies, change, openOat } = await shared()
      const dialog = await openOat()
      await dialog.getByLabel('Name').fill('Oat')
      change(oat({ name: 'Oat drink', priceDeltaMinor: 60 }))
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.getByRole('button', { name: 'Reload' }).click()
      await dialog.getByText('You both changed the name: yours are kept. Check them, then save.').waitFor()
      expect(await dialog.getByRole('spinbutton', { name: 'Default price' }).inputValue()).toBe('$0.60')
      await dialog.getByRole('button', { name: 'Save' }).click()
      await toast(page, '"Oat" saved').waitFor()
      expect(bodies.at(-1)).toEqual({ version: 2, name: 'Oat', priceDeltaMinor: 60, isDefault: false })
    })

    it('says so when they archived the add-on, or the whole group', async () => {
      const first = await shared()
      const dialog = await first.openOat()
      await dialog.getByLabel('Name').fill('Oat')
      first.change(oat({ status: 'archived' }))
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.getByRole('button', { name: 'Reload' }).click()
      await dialog.getByText('Someone archived this add-on meanwhile.', { exact: false }).waitFor()
      expect(await dialog.getByLabel('Name').inputValue()).toBe('Oat')

      const second = await shared()
      const other = await second.openOat()
      await other.getByLabel('Name').fill('Oat')
      second.change(modifiers => modifiers, { status: 'archived' })
      await other.getByRole('button', { name: 'Save' }).click()
      await other.getByRole('button', { name: 'Reload' }).click()
      await other.getByText('Someone archived this group meanwhile.', { exact: false }).waitFor()
    })

    it('closed without Reload: the page reads the group again, so the next try works', async () => {
      const { page, bodies, change, openOat } = await shared()
      const dialog = await openOat()
      await dialog.getByLabel('Name').fill('Oat')
      change(oat({ priceDeltaMinor: 60 }))
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.getByText('Someone else changed this add-on group').waitFor()
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await page.getByRole('button', { name: 'Discard', exact: true }).click()
      await row(page, 'Oat milk').getByText('$0.60', { exact: true }).waitFor()
      const again = await openOat()
      await again.getByLabel('Name').fill('Oat')
      await again.getByRole('button', { name: 'Save' }).click()
      await toast(page, '"Oat" saved').waitFor()
      expect(bodies.at(-1)).toMatchObject({ version: 2, priceDeltaMinor: 60 })
    })
  })

  it('pre-selects with the checkbox, but not past the group\'s maximum', async () => {
    const toggle = answering(SYRUPS, (group, body) => ({ modifiers: group.modifiers.map(m => (m.id === 'syr-1' ? { ...m, isDefault: Boolean(body.isDefault) } : m)) }))
    const { page } = await openGroup(backend(undefined, { 'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': toggle.handler }), 'grp-2')
    await row(page, 'Caramel').getByRole('checkbox').click()
    await expect.poll(() => row(page, 'Caramel').getByRole('checkbox').isChecked()).toBe(true)
    expect(toggle.bodies).toEqual([{ version: 1, isDefault: true }])

    // Milk: exactly 1, Whole milk is pre-selected: the others can't be.
    const { page: milk } = await openGroup()
    expect(await row(milk, 'Oat milk').getByRole('checkbox').isDisabled()).toBe(true)
    await row(milk, 'Oat milk').getByRole('button', { name: 'Actions for Oat milk' }).click()
    const set = milk.getByRole('menuitem', { name: /Set as preselected/ })
    expect(await set.getAttribute('aria-disabled')).toBe('true')
    await set.getByText('2 add-ons are pre-selected, but customers may choose at most 1.').waitFor()
  })

  it('ticks Preselected boxes without waiting: each shows at once, the changes are sent in turn (D166)', async () => {
    const sent: { id: string, body: Record<string, unknown> }[] = []
    let group = SYRUPS
    let letFirstGo: () => void = () => {}
    const firstHeld = new Promise<void>(resolve => (letFirstGo = resolve))
    const handler: MockHandler = async ({ url, body }) => {
      const id = url.pathname.split('/').pop()!
      sent.push({ id, body: body as Record<string, unknown> })
      if (sent.length === 1) await firstHeld
      const isDefault = Boolean((body as Record<string, unknown>).isDefault)
      group = { ...group, version: group.version + 1, modifiers: group.modifiers.map(m => (m.id === id ? { ...m, isDefault } : m)) }
      latest.set(group.id, group)
      return group
    }
    const { page } = await openGroup(backend(undefined, { 'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': handler }), 'grp-2')
    const box = (name: string) => row(page, name).getByRole('checkbox')

    await box('Vanilla').click()
    await expect.poll(() => sent.length).toBe(1)
    // While Vanilla is saving: the other boxes still change at once, the page isn't blocked.
    await box('Caramel').click()
    await box('Hazelnut').click()
    await box('Hazelnut').click()
    expect(await box('Vanilla').isChecked()).toBe(true)
    expect(await box('Caramel').isChecked()).toBe(true)
    expect(await box('Hazelnut').isChecked()).toBe(false)
    await row(page, 'Caramel').locator('[aria-label="Saving…"]').waitFor()
    expect(sent.length).toBe(1)

    letFirstGo()
    // Then Caramel with the version Vanilla's answer gave; Hazelnut, ticked back, is never sent.
    await expect.poll(() => sent.map(s => [s.id, s.body])).toEqual([
      ['syr-0', { version: 1, isDefault: true }],
      ['syr-1', { version: 2, isDefault: true }],
    ])
    await row(page, 'Caramel').locator('[aria-label="Saving…"]').waitFor({ state: 'detached' })
    expect(await box('Caramel').isChecked()).toBe(true)
  })

  it('puts the boxes back when a Preselected change is refused, and says why', async () => {
    const { page } = await openGroup(backend(undefined, {
      'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': () => { throw failures.conflict() },
    }), 'grp-2')
    await row(page, 'Vanilla').getByRole('checkbox').click()
    await toast(page, 'Could not change "Vanilla"').waitFor()
    await expect.poll(() => row(page, 'Vanilla').getByRole('checkbox').isChecked()).toBe(false)
  })

  it('archives an add-on after saying what customers stop seeing, and restores it', async () => {
    const archive = answering(MILK, group => ({ modifiers: group.modifiers.map(m => (m.id === 'mod-3' ? { ...m, status: 'archived' as const } : m)) }))
    const restore = answering({ ...MILK, version: 2 }, group => ({ modifiers: group.modifiers.map(m => (m.id === 'mod-9' ? { ...m, status: 'active' as const } : m)) }))
    const { page } = await openGroup(backend(undefined, {
      'POST /admin/menu/modifier-groups/{id}/modifiers/{id}/archive': archive.handler,
      'POST /admin/menu/modifier-groups/{id}/modifiers/{id}/restore': restore.handler,
    }))
    await row(page, 'Almond milk').getByRole('button', { name: 'Actions for Almond milk' }).click()
    await page.getByRole('menuitem', { name: 'Archive add-on' }).click()
    await page.getByText('Customers stop seeing it on the 18 menu items that offer “Milk choices”. You can restore it later.').waitFor()
    await page.getByRole('button', { name: 'Archive add-on' }).click()
    await toast(page, '"Almond milk" archived').waitFor()
    await expect.poll(() => rowsShown(page)).toEqual(['Whole milk', 'Oat milk'])

    await page.getByRole('button', { name: 'Archived add-ons (2)' }).click()
    await page.getByRole('button', { name: 'Restore Soy milk' }).click()
    await toast(page, '"Soy milk" restored').waitFor()
    expect(archive.bodies).toEqual([{ version: 1 }])
    expect(restore.bodies).toEqual([{ version: 2 }])
  })

  it('won\'t archive the add-on the group needs, and says why', async () => {
    const one = groupOf('grp-4', 'Cup', [addOn('c-1', 'Paper cup', 0)], { minSelect: 1, maxSelect: 1 })
    const { page } = await openGroup(backend([one]), 'grp-4')
    await row(page, 'Paper cup').getByRole('button', { name: 'Actions for Paper cup' }).click()
    const archive = page.getByRole('menuitem', { name: /Archive add-on/ })
    expect(await archive.getAttribute('aria-disabled')).toBe('true')
    await archive.getByText('A group needs at least one active add-on. Archive the group instead.').waitFor()
  })

  it('searches the group\'s add-ons', async () => {
    const { page } = await openGroup()
    await page.getByRole('textbox', { name: 'Search add-ons' }).fill('alm')
    await expect.poll(() => rowsShown(page)).toEqual(['Almond milk'])
    await page.getByRole('textbox', { name: 'Search add-ons' }).fill('rice')
    await page.getByText('No add-ons match “rice”.').waitFor()
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect.poll(() => rowsShown(page)).toEqual(['Whole milk', 'Oat milk', 'Almond milk'])
  })
})

describe('group settings', () => {
  it('saves name and rules together in one call, only what changed', async () => {
    const update = answering(MILK, (_, body) => ({ ...(body.name ? { name: String(body.name) } : {}), minSelect: Number(body.minSelect ?? 1), maxSelect: (body.maxSelect ?? 1) as number | null }))
    const { page } = await openGroup(backend(undefined, { 'PATCH /admin/menu/modifier-groups/{id}': update.handler }))
    await page.getByLabel('Group name').fill('Milk')
    await page.getByRole('radio', { name: 'Optional' }).click()
    await page.getByRole('spinbutton', { name: 'Maximum selections' }).fill('2')
    await page.getByRole('spinbutton', { name: 'Maximum selections' }).blur()
    await page.getByText('Optional · up to 2').waitFor()
    await page.getByText('Customers may choose up to 2, or none. Menu items can override these rules.').waitFor()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await toast(page, '"Milk" saved').waitFor()
    expect(update.bodies).toEqual([{ version: 1, name: 'Milk', minSelect: 0, maxSelect: 2 }])
    await expect.poll(() => page.getByRole('button', { name: 'Save changes' }).isDisabled()).toBe(true)
  })

  it('checks the rules next to their fields before sending', async () => {
    const { page, api } = await openGroup()
    await page.getByRole('spinbutton', { name: 'Minimum selections' }).fill('2')
    await page.getByRole('spinbutton', { name: 'Minimum selections' }).blur()
    await page.getByText('Can\'t be less than the minimum').waitFor()
    await page.getByLabel('No maximum').check()
    await page.getByRole('spinbutton', { name: 'Minimum selections' }).fill('4')
    await page.getByRole('spinbutton', { name: 'Minimum selections' }).blur()
    await page.getByText('Customers must choose 4, but only 3 add-ons are active.').waitFor()
    await page.getByLabel('Group name').fill('')
    await page.getByText('Name is required').waitFor()
    await page.getByRole('button', { name: 'Save changes' }).click()
    expect(writes(api.calls)).toEqual([])
  })

  it('shows a taken name on its field', async () => {
    const { page } = await openGroup(backend(undefined, {
      'PATCH /admin/menu/modifier-groups/{id}': () => {
        throw new MockFailure(409, 'MODIFIER_GROUP_NAME_TAKEN', 'There is already an add-on group named "Syrups".', { name: ['Already used by another add-on group'] })
      },
    }))
    await page.getByLabel('Group name').fill('Syrups')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Already used by another add-on group').waitFor()
    expect(await page.getByLabel('Group name').inputValue()).toBe('Syrups')
  })

  /** Someone renamed the group meanwhile: the next answer (a pre-selection) carries their name. */
  async function renamedMeanwhile() {
    const toggle = answering(SYRUPS, (group, body) => ({ name: 'Flavours', modifiers: group.modifiers.map(m => (m.id === 'syr-1' ? { ...m, isDefault: Boolean(body.isDefault) } : m)) }))
    const save = answering(SYRUPS, (_, body) => ({ name: String(body.name ?? 'Flavours'), maxSelect: (body.maxSelect ?? 3) as number | null }))
    const opened = await openGroup(backend(undefined, {
      'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': toggle.handler,
      'PATCH /admin/menu/modifier-groups/{id}': save.handler,
    }), 'grp-2')
    return { ...opened, save, preselect: () => row(opened.page, 'Caramel').getByRole('checkbox').click() }
  }

  async function setMaximum(page: Page, value: string) {
    await page.getByRole('spinbutton', { name: 'Maximum selections' }).fill(value)
    await page.getByRole('spinbutton', { name: 'Maximum selections' }).blur()
  }

  it('won\'t overwrite settings someone else changed while the draft was open; Reload keeps mine where we both changed them (D153)', async () => {
    const { page, api, preselect } = await renamedMeanwhile()
    await page.getByLabel('Group name').fill('Sweeteners')
    await setMaximum(page, '2')
    await preselect()
    await page.getByRole('heading', { level: 2, name: 'Flavours' }).waitFor()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Someone else changed this add-on group').waitFor()
    expect(api.calls.filter(c => c === 'PATCH /admin/menu/modifier-groups/grp-2')).toEqual([])
    await page.getByRole('button', { name: 'Reload' }).click()
    await page.getByText('You both changed the name: your settings are kept. Check them, then save.').waitFor()
    expect(await page.getByLabel('Group name').inputValue()).toBe('Sweeteners')
    expect(await page.getByRole('spinbutton', { name: 'Maximum selections' }).inputValue()).toBe('2')
  })

  it('Reload takes their name when only the rule was mine, and Save names their version (D153)', async () => {
    const { page, preselect, save } = await renamedMeanwhile()
    await setMaximum(page, '2')
    await preselect()
    await page.getByRole('heading', { level: 2, name: 'Flavours' }).waitFor()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByRole('button', { name: 'Reload' }).click()
    await page.getByText('Their changes are here, with your settings kept. Save to keep both.').waitFor()
    expect(await page.getByLabel('Group name').inputValue()).toBe('Flavours')
    expect(await page.getByRole('spinbutton', { name: 'Maximum selections' }).inputValue()).toBe('2')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await toast(page, '"Flavours" saved').waitFor()
    expect(save.bodies).toEqual([{ version: 2, maxSelect: 2 }])
  })

  it('asks before leaving with unsaved settings', async () => {
    const { page } = await openGroup()
    await page.getByLabel('Group name').fill('Dairy')
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Add-ons' }).click()
    await page.getByText('Discard unsaved changes?').waitFor()
  })

  it('archives the group from its page, then shows it read-only with Restore', async () => {
    const archive = answering(MILK, () => ({ status: 'archived' }))
    const restore = answering({ ...MILK, status: 'archived', version: 2 }, () => ({ status: 'active' }))
    const { page } = await openGroup(backend(undefined, {
      'POST /admin/menu/modifier-groups/{id}/archive': archive.handler,
      'POST /admin/menu/modifier-groups/{id}/restore': restore.handler,
    }))
    await page.getByRole('button', { name: 'Archive group' }).click()
    await page.getByText('18 menu items lose this choice: customers can\'t pick from it anymore.').waitFor()
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Archive group' }).click()
    await page.getByText('This add-on group is archived').waitFor()
    await page.getByText('Customers don\'t see it on the 18 menu items that use it.').waitFor()
    expect(await page.getByRole('button', { name: 'Add add-on' }).count()).toBe(0)
    expect(await page.getByRole('button', { name: /Actions for/ }).count()).toBe(0)
    expect(await page.getByLabel('Group name').isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Restore group' }).first().click()
    await page.getByRole('button', { name: 'Add add-on' }).waitFor()
    expect(archive.bodies).toEqual([{ version: 1 }])
    expect(restore.bodies).toEqual([{ version: 2 }])
  })

  it('says when a group doesn\'t exist', async () => {
    const { page } = await open(backend(), '/c/nuk/admin/add-ons/grp-404')
    await page.getByText('This add-on group doesn\'t exist').waitFor()
    await page.getByRole('link', { name: 'Back to Add-ons' }).first().waitFor()
  })
})

describe('reordering add-ons', () => {
  it('moves with buttons and keys, keeps focus, announces, and saves once with Save order', async () => {
    const order = answering(MILK, (group, body) => ({ modifiers: (body.modifierIds as string[]).map((id, i) => ({ ...group.modifiers.find(m => m.id === id)!, sortOrder: i + 1 })).concat(group.modifiers.filter(m => m.status === 'archived')) }))
    const { page } = await openGroup(backend(undefined, { 'PUT /admin/menu/modifier-groups/{id}/modifiers/order': order.handler }))
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    await page.getByRole('heading', { name: 'Reorder add-ons' }).waitFor()
    expect(await page.getByRole('button', { name: 'Move Whole milk up' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Move Whole milk down' }).click()
    await page.getByRole('button', { name: 'Move Whole milk down' }).click()
    expect(await orderShown(page)).toEqual(['Oat milk', 'Almond milk', 'Whole milk'])
    await expect.poll(() => focused(page)).toBe('Move Whole milk up')
    await expect.poll(() => page.locator('[aria-live="polite"]').filter({ hasText: 'moved' }).innerText()).toBe('Whole milk moved to position 3 of 3')
    await page.getByRole('button', { name: /Reorder Almond milk/ }).focus()
    await page.keyboard.press('ArrowUp')
    expect(await orderShown(page)).toEqual(['Almond milk', 'Oat milk', 'Whole milk'])
    await expect.poll(() => focused(page)).toBe('Reorder Almond milk (drag, or press up or down)')
    // Nothing is sent until Save order.
    expect(order.bodies).toEqual([])
    await page.getByRole('button', { name: 'Save order' }).click()
    await page.getByRole('button', { name: 'Reorder', exact: true }).waitFor()
    expect(order.bodies).toEqual([{ version: 1, modifierIds: ['mod-3', 'mod-2', 'mod-1'] }])
    expect(await rowsShown(page)).toEqual(['Almond milk', 'Oat milk', 'Whole milk'])
  })

  it('drags by the handle, and Cancel drops the moves without saving', async () => {
    const { page, api } = await openGroup()
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    await page.getByRole('button', { name: /Reorder Almond milk/ }).dragTo(page.getByRole('button', { name: /Reorder Whole milk/ }))
    await expect.poll(() => orderShown(page)).toEqual(['Almond milk', 'Whole milk', 'Oat milk'])
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(await rowsShown(page)).toEqual(['Whole milk', 'Oat milk', 'Almond milk'])
    expect(writes(api.calls)).toEqual([])
  })

  it('keeps the new order after a refused save, and Reload after a conflict', async () => {
    let tries = 0
    const fresh = { ...MILK, version: 5 }
    const { page } = await openGroup(backend([MILK], {
      'GET /admin/menu/modifier-groups/{id}': () => (tries ? fresh : MILK),
      'PUT /admin/menu/modifier-groups/{id}/modifiers/order': () => {
        tries++
        throw failures.conflict('VERSION_CONFLICT', 'This add-on group was changed by someone else. Reload it and try again.')
      },
    }))
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    await page.getByRole('button', { name: 'Move Almond milk up' }).click()
    await page.getByRole('button', { name: 'Save order' }).click()
    await page.getByText('Someone else changed this add-on group').waitFor()
    // Still reordering, the moves kept.
    expect(await orderShown(page)).toEqual(['Whole milk', 'Almond milk', 'Oat milk'])
    await page.getByRole('button', { name: 'Reload' }).click()
    await expect.poll(() => page.getByText('Someone else changed this add-on group').count()).toBe(0)
    expect(await orderShown(page)).toEqual(['Whole milk', 'Oat milk', 'Almond milk'])
  })

  it('a refresh while reordering: the save names the version the move started from, so another admin\'s order is a clash', async () => {
    const sent: unknown[] = []
    let now = MILK
    const [whole, oat, almond, soy] = MILK.modifiers
    const { page } = await openGroup(backend([MILK], {
      'GET /admin/menu/modifier-groups/{id}': () => now,
      'PUT /admin/menu/modifier-groups/{id}/modifiers/order': ({ body }) => {
        sent.push(body)
        if ((body as { version: number }).version !== now.version) throw failures.conflict('VERSION_CONFLICT', 'This add-on group was changed by someone else. Reload it and try again.')
        return now
      },
    }))
    const refreshed = async () => {
      const answer = page.waitForResponse(response => response.url().endsWith('/modifier-groups/grp-1'))
      await page.evaluate(() => new BroadcastChannel('nuk-cafe-admin:data-changed').postMessage({ features: ['modifier-groups'] }))
      await answer
    }
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    // Nothing moved yet: another admin's order shows.
    now = { ...MILK, version: 2, modifiers: [oat!, whole!, almond!, soy!].map((m, i) => ({ ...m, sortOrder: i + 1 })) }
    await refreshed()
    await expect.poll(() => orderShown(page)).toEqual(['Oat milk', 'Whole milk', 'Almond milk'])

    await page.getByRole('button', { name: 'Move Almond milk up' }).click()
    now = { ...now, name: 'Milks', version: 3, modifiers: [almond!, oat!, whole!, soy!].map((m, i) => ({ ...m, sortOrder: i + 1 })) }
    await refreshed()
    await page.getByRole('heading', { name: 'Milks' }).first().waitFor()
    expect(await orderShown(page)).toEqual(['Oat milk', 'Almond milk', 'Whole milk'])
    await page.getByRole('button', { name: 'Save order' }).click()
    await page.getByText('Someone else changed this add-on group').waitFor()
    expect(sent).toEqual([{ version: 2, modifierIds: ['mod-2', 'mod-3', 'mod-1'] }])
    await page.getByRole('button', { name: 'Reload' }).click()
    await expect.poll(() => orderShown(page)).toEqual(['Almond milk', 'Oat milk', 'Whole milk'])
  })

  it('asks before leaving with an unsaved order', async () => {
    const { page } = await openGroup()
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    await page.getByRole('button', { name: 'Move Almond milk up' }).click()
    await page.getByRole('link', { name: 'Add-ons' }).first().click()
    await page.getByText('Discard unsaved changes?').waitFor()
  })
})

describe('add-ons on a phone', () => {
  it('fits the library without scrolling sideways', async () => {
    const { page } = await open(backend(), '/c/nuk/admin/add-ons', 390)
    await card(page, 'Milk choices').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  it('shows Add-ons and Settings as tabs, row actions in a bottom sheet, and Save changes at hand', async () => {
    const toggle = answering(SYRUPS, (group, body) => ({ modifiers: group.modifiers.map(m => (m.id === 'syr-0' ? { ...m, isDefault: Boolean(body.isDefault) } : m)) }))
    const { page } = await openGroup(backend(undefined, { 'PATCH /admin/menu/modifier-groups/{id}/modifiers/{id}': toggle.handler }), 'grp-2', 390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await row(page, 'Vanilla').getByText('Default price $0.50').waitFor()
    await row(page, 'Vanilla').getByRole('button', { name: 'Actions for Vanilla' }).click()
    const sheet = page.getByRole('dialog', { name: 'Vanilla' })
    await sheet.getByRole('button', { name: 'Edit add-on' }).waitFor()
    await sheet.getByRole('button', { name: 'Set as preselected' }).click()
    await expect.poll(() => toggle.bodies).toEqual([{ version: 1, isDefault: true }])
    await row(page, 'Vanilla').getByText('Preselected').waitFor()

    await page.getByRole('tab', { name: /Settings/ }).click()
    await page.getByLabel('Group name').fill('Flavors')
    // While the name field has the keyboard, the bar steps aside; it comes back on blur
    const bar = page.getByRole('toolbar', { name: 'Settings actions' })
    await expect.poll(() => bar.isVisible()).toBe(false)
    await page.getByLabel('Group name').blur()
    const save = bar.getByRole('button', { name: 'Save changes' })
    await save.waitFor()
    const box = (await save.boundingBox())!
    expect(box.y + box.height).toBeGreaterThan(844 - 40)
    await page.getByRole('tab', { name: /Add-ons/ }).click()
    await row(page, 'Vanilla').waitFor()
  })
  it('opens an add-on from its name, with its actions beside the name (not inside it)', async () => {
    const { page } = await openGroup(backend(), 'grp-1', 390)
    const target = row(page, 'Oat milk').getByRole('button', { name: 'Oat milk', exact: true })
    const actions = row(page, 'Oat milk').getByRole('button', { name: 'Actions for Oat milk' })
    expect(await actions.evaluate(el => el.parentElement?.closest('button, a') === null)).toBe(true)
    expect((await actions.boundingBox())!.x).toBeGreaterThanOrEqual((await target.boundingBox())!.x + (await target.boundingBox())!.width)
    await target.click()
    await page.getByRole('dialog', { name: 'Edit add-on' }).waitFor()
  })

  it('puts Cancel and Save order at the bottom of the screen while reordering', async () => {
    const { page } = await openGroup(backend(), 'grp-1', 390)
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    const bar = page.getByRole('toolbar', { name: 'Reorder' })
    await bar.getByRole('button', { name: 'Save order' }).waitFor()
    const box = (await bar.boundingBox())!
    expect(Math.round(box.y + box.height)).toBe(844)
    await bar.getByRole('button', { name: 'Cancel' }).click()
    await row(page, 'Oat milk').waitFor()
  })
})

describe('add-on rows by the width of their column', () => {
  // The list is a container (D82): beside the settings column at 1024px it's narrow and stacks;
  // at 1440px it has room for the price and Preselected columns.
  it('stacks beside the settings column at 1024px', async () => {
    const { page } = await openGroup(backend(), 'grp-1', 1024)
    await row(page, 'Oat milk').getByText(/^Default price/).waitFor()
    expect(await page.getByRole('checkbox', { name: 'Oat milk is preselected' }).isVisible()).toBe(false)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  it('shows the price and Preselected columns at 1440px', async () => {
    const { page } = await openGroup(backend(), 'grp-1', 1440)
    await page.getByRole('checkbox', { name: 'Oat milk is preselected' }).waitFor()
    expect(await row(page, 'Oat milk').getByText(/^Default price/).isVisible()).toBe(false)
    const reorderPosition = async () => {
      await page.getByRole('button', { name: 'Reorder', exact: true }).click()
      const bar = page.getByRole('toolbar', { name: 'Reorder' })
      await bar.waitFor()
      return bar.evaluate(el => getComputedStyle(el).position)
    }
    // From lg the bar sticks to the bottom of the panel (pinned) instead of sitting above the list.
    expect(await reorderPosition()).toBe('sticky')
  })
})
