import type { Page } from '#shared/contracts/common'
import { totalPages } from '#shared/contracts/common'
import type { AvailabilityRuleRef } from '#shared/contracts/menu-availability'
import type { MenuImage } from '#shared/contracts/media'
import type { CreateItemInput, ItemCounts, ItemCountsQuery, ItemListQuery, ItemModifierGroup, ItemModifierGroupsInput, ItemVersionInput, MenuItem, MenuItemSummary, ReorderItemsInput, RestoreItemInput, UpdateItemInput } from '#shared/contracts/menu-items'
import { ITEM_STATUSES, MAX_ITEMS } from '#shared/contracts/menu-items'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, requireAtMost, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import type { Actor } from '#server/features/identity'
import { attachStatements, imageSets, mediaNotAvailable, releaseStatement } from '#server/features/media'
import { auditStatement, withIdempotency } from '#server/features/platform'
import * as availabilityRepo from './availability.repository'
import { planRuleLinks, ruleLinksFailure } from './availability.service'
import { categoryNotALeaf, categoryNotAvailable, itemChanged, itemHasHistory, itemInWrongState, itemLimit, itemNotFound, itemSelectionRules, itemsChanged, modifierGroupNotAvailable, modifierNotAvailable, nothingToSell, optionSetNotAvailable, priceGrid } from './items.errors'
import * as categoriesRepo from './categories.repository'
import * as repo from './items.repository'
import type { GroupWithModifiers, ItemGroupRow, ItemRow, SetWithValues, VariationRow } from './items.repository'
import type { GridEntry, GridPlan } from './items.rules'
import { isGridProblem, planGrid } from './items.rules'
import { selectionProblem } from './modifiers.rules'

/**
 * Menu items (docs/server/data-model.md → Menu, D44, D60, D61). The item's `version` locks the item,
 * its option sets, its variations, its add-on groups and its availability rules. Writes check
 * everything first (for precise errors), then re-check the things other admins could change
 * meanwhile (category, option sets and values, add-on groups and add-ons, rules, image) inside the
 * batch.
 */

// --- Reading ---

interface AddOns {
  rows: ItemGroupRow[]
  groups: GroupWithModifiers[]
  prices: Map<string, number>
}

/** The item's add-on groups with the rules and prices that apply on it. */
function toItemGroups({ rows, groups, prices }: AddOns): ItemModifierGroup[] {
  return rows.flatMap((row) => {
    const group = groups.find(g => g.id === row.groupId)
    if (!group) return []
    const modifiers = [...group.modifiers.filter(m => m.status === 'active'), ...group.modifiers.filter(m => m.status === 'archived' && prices.has(m.id))]
    return [{
      id: group.id,
      name: group.name,
      status: group.status,
      minSelect: row.rulesOverridden ? row.minSelect! : group.minSelect,
      maxSelect: row.rulesOverridden ? row.maxSelect : group.maxSelect,
      rulesOverridden: row.rulesOverridden,
      modifiers: modifiers.map(m => ({
        id: m.id,
        name: m.name,
        priceDeltaMinor: prices.get(m.id) ?? m.priceDeltaMinor,
        defaultPriceDeltaMinor: m.priceDeltaMinor,
        priceOverridden: prices.has(m.id),
        isDefault: m.isDefault,
        status: m.status,
      })),
    }]
  })
}

async function loadAddOns(db: Db, tenantId: string, itemId: string): Promise<AddOns> {
  const [rows, prices] = await Promise.all([repo.itemGroups(db, tenantId, itemId), repo.itemModifierPrices(db, tenantId, itemId)])
  return { rows, prices, groups: await repo.groupsWithModifiers(db, tenantId, rows.map(r => r.groupId)) }
}

function toItem(row: ItemRow, sets: SetWithValues[], variations: VariationRow[], addOns: AddOns, rules: AvailabilityRuleRef[], image: MenuImage | undefined): MenuItem {
  const setIndex = new Map<string, number>()
  const valueName = new Map<string, string>()
  const archived = new Set<string>()
  sets.forEach((set, i) => set.values.forEach((value) => {
    setIndex.set(value.id, i)
    valueName.set(value.id, value.name)
    if (value.status === 'archived') archived.add(value.id)
  }))
  const visible = variations.filter(v => v.status !== 'retired').map((variation) => {
    const valueIds = (variation.combinationKey ? variation.combinationKey.split(',') : [])
      .sort((a, b) => (setIndex.get(a) ?? 0) - (setIndex.get(b) ?? 0))
    const hidden = valueIds.some(id => archived.has(id))
    return {
      hidden,
      variation: {
        id: variation.id,
        valueIds,
        label: valueIds.map(id => valueName.get(id) ?? '?').join(', '),
        priceMinor: variation.priceMinor,
        status: variation.status as 'active' | 'disabled',
        sellable: variation.status === 'active' && variation.priceMinor !== null && !hidden,
      },
    }
  })
  const usedValues = new Set(visible.flatMap(v => v.variation.valueIds))
  return {
    id: row.id,
    categoryId: row.categoryId,
    name: row.name,
    description: row.description,
    image: row.imageAssetId && image ? { id: row.imageAssetId, url: image.card, display: image } : null,
    status: row.status,
    sortOrder: row.sortOrder,
    optionSets: sets.map(set => ({
      id: set.id,
      name: set.name,
      status: set.status,
      values: [...set.values.filter(v => v.status === 'active'), ...set.values.filter(v => v.status === 'archived' && usedValues.has(v.id))],
    })),
    variations: [...visible.filter(v => !v.hidden), ...visible.filter(v => v.hidden)].map(v => v.variation),
    modifierGroups: toItemGroups(addOns),
    availabilityRules: rules,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }
}

async function loadItem(db: Db, tenantId: string, id: string): Promise<MenuItem> {
  const row = await repo.findItem(db, tenantId, id)
  if (!row) throw itemNotFound()
  const [sets, variations, addOns, rules, image] = await Promise.all([
    repo.itemSetIds(db, tenantId, id).then(ids => repo.setsWithValues(db, tenantId, ids)),
    repo.variationsOf(db, tenantId, id),
    loadAddOns(db, tenantId, id),
    availabilityRepo.itemRules(db, tenantId, id),
    row.imageAssetId ? imageSets(db, tenantId, [row.imageAssetId]).then(found => found.get(row.imageAssetId!)) : undefined,
  ])
  return toItem(row, sets, variations, addOns, rules, image)
}

export async function listItems(db: Db, tenantId: string, query: ItemListQuery): Promise<Page<MenuItemSummary>> {
  const { rows, total } = await repo.listItems(db, tenantId, query)
  const images = await imageSets(db, tenantId, rows.flatMap(row => row.imageAssetId ? [row.imageAssetId] : []))
  return {
    items: rows.map(row => ({
      id: row.id,
      name: row.name,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      status: row.status,
      imageUrl: row.imageAssetId ? images.get(row.imageAssetId)?.card ?? null : null,
      image: row.imageAssetId ? images.get(row.imageAssetId) ?? null : null,
      priceMinMinor: row.priceMin,
      priceMaxMinor: row.priceMax,
      sortOrder: row.sortOrder,
      version: row.version,
      updatedAt: toIso(row.updatedAt),
      deleteBlocker: row.deleteBlocker,
    })),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: totalPages(total, query.pageSize),
  }
}

/** The list's status tabs and its "No photo" hint (D160) in one read: every status, zeros included. */
export async function countItems(db: Db, tenantId: string, query: ItemCountsQuery): Promise<ItemCounts> {
  const counts = Object.fromEntries(ITEM_STATUSES.map(status => [status, { items: 0, withoutPhoto: 0 }])) as ItemCounts
  for (const row of await repo.countItems(db, tenantId, query)) counts[row.status] = { items: row.items, withoutPhoto: row.withoutPhoto }
  return counts
}

export async function getItem(db: Db, tenantId: string, id: string): Promise<MenuItem> {
  return loadItem(db, tenantId, id)
}

// --- Checks shared by the writes ---

async function ensureLeafCategory(db: Db, tenantId: string, categoryId: string) {
  const category = await categoriesRepo.findCategory(db, tenantId, categoryId)
  if (!category || category.status !== 'active') throw categoryNotAvailable()
  if (await categoriesRepo.countChildren(db, tenantId, categoryId) > 0) throw categoryNotALeaf()
}

/** The chosen option sets with their values; newly chosen ones must be active. */
async function loadSets(db: Db, tenantId: string, setIds: string[], alreadyOnItem: string[] = []): Promise<SetWithValues[]> {
  const sets = await repo.setsWithValues(db, tenantId, setIds)
  setIds.forEach((id, i) => {
    const set = sets.find(s => s.id === id)
    if (!set || (set.status !== 'active' && !alreadyOnItem.includes(id))) throw optionSetNotAvailable(i)
  })
  return sets
}

function plan(sets: SetWithValues[], existing: VariationRow[], entries: GridEntry[]): GridPlan {
  const result = planGrid(
    sets.map(set => ({ id: set.id, activeValueIds: set.values.filter(v => v.status === 'active').map(v => v.id), archivedValueIds: set.values.filter(v => v.status === 'archived').map(v => v.id) })),
    existing,
    entries,
  )
  if (isGridProblem(result)) throw priceGrid(result)
  return result
}

/** The statements that write a planned grid: update or create each cell, retire what left the grid. */
function gridStatements(db: Db, tenantId: string, itemId: string, grid: GridPlan, now: Date): Statement[] {
  return [
    ...grid.cells.flatMap(cell => cell.id
      ? [repo.updateVariationStatement(db, tenantId, itemId, cell.id, { priceMinor: cell.priceMinor, status: cell.status, sortOrder: cell.sortOrder }, now)]
      : repo.insertVariationStatements(db, tenantId, itemId, { ...cell, id: newId() }, now)),
    ...repo.retireVariationsStatements(db, tenantId, itemId, grid.retire, now),
  ]
}

const gridValueIds = (grid: GridPlan) => [...new Set(grid.cells.flatMap(cell => cell.valueIds))]

interface AddOnPlan {
  groups: { groupId: string, rules: { minSelect: number, maxSelect: number | null } | null }[]
  prices: { modifierId: string, priceDeltaMinor: number }[]
  /** Groups not on the item before: they must be active (checked again in the batch). */
  newGroupIds: string[]
  /** Add-ons priced now but not before: they must be active (checked again in the batch). */
  newPricedIds: string[]
}

/**
 * Checks the submitted add-on groups. A group newly offered must be active; one already on the item
 * may stay after it was archived. The item's own rules must be possible with the group's active
 * add-ons and defaults. Its own prices are for add-ons of that group: active ones, or archived ones
 * it already had a price for (so the form can send back what it read).
 */
async function planAddOns(db: Db, tenantId: string, input: ItemModifierGroupsInput, current?: AddOns): Promise<AddOnPlan> {
  const currentIds = current?.rows.map(r => r.groupId) ?? []
  const groups = await repo.groupsWithModifiers(db, tenantId, input.map(g => g.groupId))
  const plan: AddOnPlan = { groups: [], prices: [], newGroupIds: [], newPricedIds: [] }
  input.forEach((entry, i) => {
    const group = groups.find(g => g.id === entry.groupId)
    const isNew = !currentIds.includes(entry.groupId)
    if (!group || (group.status !== 'active' && isNew)) throw modifierGroupNotAvailable(i)
    if (isNew) plan.newGroupIds.push(group.id)

    if (entry.rules) {
      const active = group.modifiers.filter(m => m.status === 'active')
      const problem = selectionProblem({ ...entry.rules, active: active.length, defaults: active.filter(m => m.isDefault).length })
      if (problem) {
        const field = problem.field === 'modifiers' ? `modifierGroups.${i}.rules` : `modifierGroups.${i}.rules.${problem.field}`
        throw itemSelectionRules(field, problem.message)
      }
    }
    plan.groups.push({ groupId: group.id, rules: entry.rules })

    entry.prices.forEach((price, j) => {
      const modifier = group.modifiers.find(m => m.id === price.modifierId)
      const pricedBefore = !isNew && current!.prices.has(price.modifierId)
      if (!modifier || (modifier.status !== 'active' && !pricedBefore)) throw modifierNotAvailable(`modifierGroups.${i}.prices.${j}.modifierId`)
      if (!pricedBefore) plan.newPricedIds.push(modifier.id)
      plan.prices.push(price)
    })
  })
  return plan
}

/** The guards for a planned add-on list: whatever it newly uses is still active. */
const addOnGuards = (db: Db, tenantId: string, plan: AddOnPlan | undefined): Statement[] => [
  ...(plan?.newGroupIds.length ? [repo.requireActiveGroups(db, tenantId, plan.newGroupIds)] : []),
  ...(plan ? repo.requireActiveModifiers(db, tenantId, plan.newPricedIds) : []),
]

const audit = (db: Db, actor: Actor, action: string, itemId: string, metadata: Record<string, unknown>) =>
  auditStatement(db, actor, { action: `menu.item.${action}`, targetType: 'menu_item', targetId: itemId, metadata })

/** What an item write's guards depend on, to say which one stopped it. */
interface ItemCheck {
  itemId?: string
  version?: number
  /** A new or restored item: it takes one of the cafe's places. */
  addsItem?: boolean
  categoryId?: string
  setIds?: string[]
  valueIds?: string[]
  addOns?: { input: ItemModifierGroupsInput, plan: AddOnPlan }
  rules?: { ids: string[], added: string[] }
  imageId?: string | null
}

/** Runs an item write; when a guard stops it, says which. */
async function runItemBatch(db: Db, tenantId: string, statements: Statement[], check: ItemCheck) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    await itemRefusal(db, tenantId, check)
  }
}

/**
 * Why a guard stopped an item write: the item changed, the cafe has as many as it can, its category
 * (or the target one) is no longer an active leaf, an option set or value, add-on group or add-on,
 * or newly chosen availability rule was archived, or the image expired.
 */
async function itemRefusal(db: Db, tenantId: string, check: ItemCheck): Promise<never> {
  if (check.itemId !== undefined) {
    const item = await repo.findItem(db, tenantId, check.itemId)
    if (!item) throw itemNotFound()
    if (item.version !== check.version) throw itemChanged()
  }
  if (check.addsItem && await repo.listedItemCount(db, tenantId) >= MAX_ITEMS) throw itemLimit()
  if (check.categoryId) await ensureLeafCategory(db, tenantId, check.categoryId)
  if (check.setIds?.length) {
    const sets = await repo.setsWithValues(db, tenantId, check.setIds)
    const archivedSet = check.setIds.findIndex(id => sets.find(s => s.id === id)?.status !== 'active')
    if (archivedSet >= 0) throw optionSetNotAvailable(archivedSet)
    const activeValues = new Set(sets.flatMap(s => s.values.filter(v => v.status === 'active').map(v => v.id)))
    if (check.valueIds?.some(id => !activeValues.has(id))) throw priceGrid({ field: 'variations', message: 'An option value was archived while saving. Reload the item and try again.' })
  }
  if (check.addOns) {
    const { input, plan } = check.addOns
    const groups = await repo.groupsWithModifiers(db, tenantId, input.map(g => g.groupId))
    const isActive = (groupId: string) => groups.find(g => g.id === groupId)?.status === 'active'
    const archivedGroup = input.findIndex(g => plan.newGroupIds.includes(g.groupId) && !isActive(g.groupId))
    if (archivedGroup >= 0) throw modifierGroupNotAvailable(archivedGroup)
    const activeModifiers = new Set(groups.flatMap(g => g.modifiers.filter(m => m.status === 'active').map(m => m.id)))
    for (const [i, group] of input.entries()) {
      const j = group.prices.findIndex(p => plan.newPricedIds.includes(p.modifierId) && !activeModifiers.has(p.modifierId))
      if (j >= 0) throw modifierNotAvailable(`modifierGroups.${i}.prices.${j}.modifierId`)
    }
  }
  const ruleError = check.rules && await ruleLinksFailure(db, tenantId, check.rules.ids, check.rules.added)
  if (ruleError) throw ruleError
  if (check.imageId) throw mediaNotAvailable('imageId')
  throw itemChanged()
}

// --- Writes ---

/** Checks a new item, and plans its write: a draft at the end of its category. */
async function planNewItem(db: Db, actor: Actor, input: CreateItemInput): Promise<{ id: string, statements: Statement[], check: ItemCheck }> {
  const { tenantId } = actor
  await ensureLeafCategory(db, tenantId, input.categoryId)
  const sets = await loadSets(db, tenantId, input.optionSetIds)
  const grid = plan(sets, [], input.variations)
  const addOns = await planAddOns(db, tenantId, input.modifierGroups)
  const addedRules = await planRuleLinks(db, tenantId, input.availabilityRuleIds)
  const imageStatements = input.imageId ? await attachStatements(db, tenantId, input.imageId, 'imageId') : []

  const id = newId()
  const now = new Date()
  const valueIds = gridValueIds(grid)
  const statements = [
    repo.requireLeafCategory(db, tenantId, input.categoryId),
    ...(input.optionSetIds.length ? [repo.requireActiveSets(db, tenantId, input.optionSetIds)] : []),
    ...(valueIds.length ? [repo.requireActiveValues(db, tenantId, valueIds)] : []),
    ...addOnGuards(db, tenantId, addOns),
    ...availabilityRepo.requireActiveRules(db, tenantId, addedRules),
    repo.insertItemStatement(db, { id, tenantId, categoryId: input.categoryId, name: input.name, description: input.description, imageAssetId: input.imageId, sortOrder: await repo.nextItemOrder(db, tenantId, input.categoryId) }, now),
    // After the insert, so two at once can't both take the last place (D310).
    requireAtMost(db, repo.listedItemCount(db, tenantId), MAX_ITEMS),
    ...repo.replaceOptionSetsStatements(db, tenantId, id, input.optionSetIds),
    ...gridStatements(db, tenantId, id, grid, now),
    ...repo.replaceModifierGroupsStatements(db, tenantId, id, addOns.groups, addOns.prices),
    ...availabilityRepo.replaceItemRulesStatements(db, tenantId, id, input.availabilityRuleIds),
    ...imageStatements,
    audit(db, actor, 'create', id, { categoryId: input.categoryId, optionSets: input.optionSetIds.length, versions: grid.cells.length, addOnGroups: addOns.groups.length, availabilityRules: input.availabilityRuleIds }),
  ]
  const check = { addsItem: true, categoryId: input.categoryId, setIds: input.optionSetIds, valueIds, addOns: { input: input.modifierGroups, plan: addOns }, rules: { ids: input.availabilityRuleIds, added: addedRules }, imageId: input.imageId }
  return { id, statements, check }
}

/** A new item, as a draft. Every call makes one: a request goes through `createItemOnce`. */
export async function createItem(db: Db, actor: Actor, input: CreateItemInput): Promise<MenuItem> {
  const { id, statements, check } = await planNewItem(db, actor, input)
  await runItemBatch(db, actor.tenantId, statements, check)
  return loadItem(db, actor.tenantId, id)
}

/**
 * A new item from a request (header `Idempotency-Key`): a retry after a lost answer gets the item
 * already made, as it is now, never a second one. 404 when it was deleted since.
 */
export async function createItemOnce(db: Db, actor: Actor, input: CreateItemInput, key: string): Promise<MenuItem> {
  const { tenantId } = actor
  const scope = { tenantId, actorId: actor.userId, operation: 'menu.item.create', key }
  let check: ItemCheck = {}
  async function work() {
    const planned = await planNewItem(db, actor, input)
    check = planned.check
    return { statements: planned.statements, response: { id: planned.id } }
  }
  let created: { response: { id: string } }
  try {
    created = await withIdempotency(db, scope, input, work)
  }
  catch (error) {
    // The same request may have committed while this one was checked: its photo then reads as in
    // use. That's the item already made, not a refusal.
    const replayed = await withIdempotency(db, scope, input, work, { replayOnly: () => error as Error }).catch((refusal: unknown) => {
      if (!isStaleWrite(refusal)) throw refusal
    })
    created = replayed ?? await itemRefusal(db, tenantId, check)
  }
  return loadItem(db, tenantId, created.response.id)
}

/**
 * Changes an item. Moving it puts it at the end of its new category; a new image is attached and
 * the old one released; new option sets need the new grid, and a grid alone replaces the current
 * one's prices and switches. An active item must keep something to sell.
 */
export async function updateItem(db: Db, actor: Actor, id: string, input: UpdateItemInput): Promise<MenuItem> {
  const { tenantId } = actor
  const item = await repo.findItem(db, tenantId, id)
  if (!item) throw itemNotFound()
  if (item.version !== input.version) throw itemChanged()
  if (item.status === 'archived') throw itemInWrongState('This menu item is archived. Restore it first.')

  const moving = input.categoryId !== undefined && input.categoryId !== item.categoryId
  if (moving) await ensureLeafCategory(db, tenantId, input.categoryId!)

  const currentSetIds = await repo.itemSetIds(db, tenantId, id)
  const setIds = input.optionSetIds ?? currentSetIds
  const setsChanged = input.optionSetIds !== undefined && input.optionSetIds.join() !== currentSetIds.join()
  const newSetIds = setIds.filter(setId => !currentSetIds.includes(setId))
  let grid: GridPlan | undefined
  if (input.variations) {
    const sets = await loadSets(db, tenantId, setIds, currentSetIds)
    grid = plan(sets, await repo.variationsOf(db, tenantId, id), input.variations)
  }
  const addOns = input.modifierGroups ? await planAddOns(db, tenantId, input.modifierGroups, await loadAddOns(db, tenantId, id)) : undefined
  const ruleIds = input.availabilityRuleIds
  const addedRules = ruleIds ? await planRuleLinks(db, tenantId, ruleIds, (await availabilityRepo.itemRules(db, tenantId, id)).map(r => r.id)) : []

  const imageChanging = input.imageId !== undefined && input.imageId !== item.imageAssetId
  const imageStatements = imageChanging
    ? [...(item.imageAssetId ? [releaseStatement(db, tenantId, item.imageAssetId)] : []), ...(input.imageId ? await attachStatements(db, tenantId, input.imageId, 'imageId') : [])]
    : []

  const now = new Date()
  const changes = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.description !== undefined && { description: input.description }),
    ...(moving && { categoryId: input.categoryId, sortOrder: await repo.nextItemOrder(db, tenantId, input.categoryId!) }),
    ...(imageChanging && { imageAssetId: input.imageId }),
  }
  const valueIds = grid ? gridValueIds(grid) : []
  await runItemBatch(db, tenantId, [
    repo.touchItemStatement(db, tenantId, id, input.version, now, changes, ['draft', 'active']),
    requireOneChange(db),
    ...(moving ? [repo.requireLeafCategory(db, tenantId, input.categoryId!)] : []),
    ...(newSetIds.length ? [repo.requireActiveSets(db, tenantId, newSetIds)] : []),
    ...(valueIds.length ? [repo.requireActiveValues(db, tenantId, valueIds)] : []),
    ...addOnGuards(db, tenantId, addOns),
    ...availabilityRepo.requireActiveRules(db, tenantId, addedRules),
    ...(setsChanged ? repo.replaceOptionSetsStatements(db, tenantId, id, setIds) : []),
    ...(grid ? gridStatements(db, tenantId, id, grid, now) : []),
    ...(addOns ? repo.replaceModifierGroupsStatements(db, tenantId, id, addOns.groups, addOns.prices) : []),
    ...(ruleIds ? availabilityRepo.replaceItemRulesStatements(db, tenantId, id, ruleIds) : []),
    ...imageStatements,
    ...(item.status === 'active' ? [repo.requireSellable(db, tenantId, id)] : []),
    audit(db, actor, moving ? 'move' : 'update', id, {
      fields: [...Object.keys(changes).filter(k => k !== 'sortOrder'), ...(setsChanged ? ['optionSetIds'] : []), ...(grid ? ['variations'] : []), ...(addOns ? ['modifierGroups'] : []), ...(ruleIds ? ['availabilityRuleIds'] : [])],
      ...(moving && { from: item.categoryId, to: input.categoryId }),
    }),
  ], { itemId: id, version: input.version, categoryId: moving ? input.categoryId : undefined, setIds: newSetIds, valueIds, addOns: addOns && { input: input.modifierGroups!, plan: addOns }, rules: ruleIds && { ids: ruleIds, added: addedRules }, imageId: imageChanging ? input.imageId : undefined })
  return loadItem(db, tenantId, id)
}

/** draft → active: customers see it (when its category is active). Needs something to sell. */
export async function publishItem(db: Db, actor: Actor, id: string, input: ItemVersionInput): Promise<MenuItem> {
  const { tenantId } = actor
  const item = await openForAction(db, tenantId, id, input.version, ['draft'], 'Only a draft can be published.')
  await ensureLeafCategory(db, tenantId, item.categoryId)
  if (await repo.countSellable(db, tenantId, id) === 0) throw nothingToSell()
  await runItemBatch(db, tenantId, [
    repo.touchItemStatement(db, tenantId, id, input.version, new Date(), { status: 'active' }, ['draft']),
    requireOneChange(db),
    repo.requireLeafCategory(db, tenantId, item.categoryId),
    repo.requireSellable(db, tenantId, id),
    audit(db, actor, 'publish', id, {}),
  ], { itemId: id, version: input.version, categoryId: item.categoryId })
  return loadItem(db, tenantId, id)
}

/** active → draft: hidden from customers, still editable. */
export async function unpublishItem(db: Db, actor: Actor, id: string, input: ItemVersionInput): Promise<MenuItem> {
  const { tenantId } = actor
  await openForAction(db, tenantId, id, input.version, ['active'], 'Only a published item can be unpublished.')
  await runItemBatch(db, tenantId, [
    repo.touchItemStatement(db, tenantId, id, input.version, new Date(), { status: 'draft' }, ['active']),
    requireOneChange(db),
    audit(db, actor, 'unpublish', id, {}),
  ], { itemId: id, version: input.version })
  return loadItem(db, tenantId, id)
}

/** Archives a draft or active item. It keeps its image, versions and ids (orders refer to them). */
export async function archiveItem(db: Db, actor: Actor, id: string, input: ItemVersionInput): Promise<MenuItem> {
  const { tenantId } = actor
  await openForAction(db, tenantId, id, input.version, ['draft', 'active'], 'This menu item is already archived.')
  await runItemBatch(db, tenantId, [
    repo.touchItemStatement(db, tenantId, id, input.version, new Date(), { status: 'archived' }, ['draft', 'active']),
    requireOneChange(db),
    audit(db, actor, 'archive', id, {}),
  ], { itemId: id, version: input.version })
  return loadItem(db, tenantId, id)
}

/**
 * archived → draft, at the end of its category, or of the one chosen instead (`categoryId`): an
 * archived item can't be moved, so this is its way out of a category that can't hold items anymore.
 * Whichever it is must be an active leaf, checked again in the batch. An undo (D152)
 * puts it back where it was instead (its place was kept while archived), in the status it had:
 * back to published passes Publish's checks, so it never shows customers an item with nothing to sell.
 * Either way it takes one of the cafe's places (`MAX_ITEMS`): refused while there is none.
 */
export async function restoreItem(db: Db, actor: Actor, id: string, input: RestoreItemInput): Promise<MenuItem> {
  const { tenantId } = actor
  const item = await openForAction(db, tenantId, id, input.version, ['archived'], 'This menu item isn\'t archived.')
  const categoryId = input.categoryId ?? item.categoryId
  const moving = categoryId !== item.categoryId
  await ensureLeafCategory(db, tenantId, categoryId)
  const status = input.undo?.status ?? 'draft'
  const publishing = status === 'active'
  if (publishing && await repo.countSellable(db, tenantId, id) === 0) throw nothingToSell()
  const changes = input.undo ? { status } : { status, categoryId, sortOrder: await repo.nextItemOrder(db, tenantId, categoryId) }
  await runItemBatch(db, tenantId, [
    repo.touchItemStatement(db, tenantId, id, input.version, new Date(), changes, ['archived']),
    requireOneChange(db),
    // An archived item isn't counted, so coming back needs a place like a new one (D310).
    requireAtMost(db, repo.listedItemCount(db, tenantId), MAX_ITEMS),
    repo.requireLeafCategory(db, tenantId, categoryId),
    ...(publishing ? [repo.requireSellable(db, tenantId, id)] : []),
    audit(db, actor, 'restore', id, input.undo ? { undo: true, status } : moving ? { from: item.categoryId, to: categoryId } : {}),
  ], { itemId: id, version: input.version, addsItem: true, categoryId })
  return loadItem(db, tenantId, id)
}

/**
 * Deletes a draft or archived item for good (D200), only while no order line sold it and no
 * promotion names it, checked first for the refusal and again in the batch (an order placed
 * meanwhile). Its image is released (purged after 24 hours); the audit row keeps its name.
 */
export async function deleteItem(db: Db, actor: Actor, id: string, input: ItemVersionInput): Promise<void> {
  const { tenantId } = actor
  const item = await repo.findItemForDelete(db, tenantId, id)
  if (!item) throw itemNotFound()
  if (item.version !== input.version) throw itemChanged()
  if (item.status === 'active') throw itemInWrongState('Archive this menu item before deleting it.')
  if (item.deleteBlocker) throw itemHasHistory(item.deleteBlocker)
  try {
    await db.batch([
      repo.deleteItemStatement(db, tenantId, id, input.version),
      requireOneChange(db),
      ...(item.imageAssetId ? [releaseStatement(db, tenantId, item.imageAssetId)] : []),
      audit(db, actor, 'delete', id, { name: item.name, status: item.status }),
    ])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    const now = await repo.findItemForDelete(db, tenantId, id)
    if (!now) throw itemNotFound()
    if (now.version !== input.version) throw itemChanged()
    if (now.deleteBlocker) throw itemHasHistory(now.deleteBlocker)
    throw itemChanged()
  }
}

async function openForAction(db: Db, tenantId: string, id: string, version: number, from: ItemRow['status'][], wrongState: string): Promise<ItemRow> {
  const item = await repo.findItem(db, tenantId, id)
  if (!item) throw itemNotFound()
  if (item.version !== version) throw itemChanged()
  if (!from.includes(item.status)) throw itemInWrongState(wrongState)
  return item
}

/** Puts a category's drafts and active items in the given order; the list must be exactly them. */
export async function reorderItems(db: Db, actor: Actor, input: ReorderItemsInput): Promise<void> {
  const { tenantId } = actor
  const listed = await repo.listedItems(db, tenantId, input.categoryId)
  const known = new Map(listed.map(i => [i.id, i.version]))
  if (listed.length !== input.items.length || input.items.some(i => known.get(i.id) !== i.version)) throw itemsChanged()
  const now = new Date()
  try {
    await db.batch([
      repo.requireListedCount(db, tenantId, input.categoryId, input.items.length),
      ...input.items.flatMap((item, i) => [repo.positionItemStatement(db, tenantId, input.categoryId, item.id, item.version, i + 1, now), requireOneChange(db)]),
      audit(db, actor, 'reorder', input.categoryId, { categoryId: input.categoryId, order: input.items.map(i => i.id) }),
    ] as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isStaleWrite(error)) throw itemsChanged()
    throw error
  }
}
