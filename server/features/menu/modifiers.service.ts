import type { AddModifierInput, CreateModifierGroupInput, ModifierGroup, ModifierGroupListQuery, ModifierVersionInput, ReorderModifiersInput, UpdateModifierGroupInput, UpdateModifierInput } from '#shared/contracts/menu-modifiers'
import { MAX_MODIFIER_GROUPS } from '#shared/contracts/menu-modifiers'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireAtMost, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import type { Actor } from '#server/features/identity'
import { auditStatement } from '#server/features/platform'
import { itemCountsByGroup } from './items.repository'
import { modifierArchived, modifierGroupArchived, modifierGroupArchivedFirst, modifierGroupChanged, modifierInUse, modifierGroupLimit, modifierGroupNameTaken, modifierGroupNotFound, modifierNameTaken, modifierNotArchived, modifierNotFound, modifiersChanged, selectionRules } from './modifiers.errors'
import * as repo from './modifiers.repository'
import type { ModifierGroupRow, ModifierRow } from './modifiers.repository'
import type { SelectionState } from './modifiers.rules'
import { selectionProblem } from './modifiers.rules'

/**
 * The Add-ons library (docs/server/data-model.md → Menu, D44, D59). Same shape as the Options
 * library (D58): the group's `version` locks the group and its add-ons. Every change is checked
 * against the selection rules twice: before writing, for a precise message, and in the batch,
 * against whatever changed in between.
 */

function toGroup(row: ModifierGroupRow, modifiers: ModifierRow[], itemCounts: Map<string, number>): ModifierGroup {
  const own = modifiers.filter(m => m.groupId === row.id)
  return {
    id: row.id,
    name: row.name,
    minSelect: row.minSelect,
    maxSelect: row.maxSelect,
    status: row.status,
    modifiers: [...own.filter(m => m.status === 'active'), ...own.filter(m => m.status !== 'active')]
      .map(m => ({ id: m.id, name: m.name, priceDeltaMinor: m.priceDeltaMinor, isDefault: m.isDefault, sortOrder: m.sortOrder, status: m.status, deleteBlocker: m.deleteBlocker })),
    itemCount: itemCounts.get(row.id) ?? 0,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    deleteBlocker: row.deleteBlocker,
  }
}

async function loadGroup(db: Db, tenantId: string, id: string): Promise<ModifierGroup> {
  const row = await repo.findGroup(db, tenantId, id)
  if (!row) throw modifierGroupNotFound()
  const [modifiers, itemCounts] = await Promise.all([repo.modifiersOf(db, tenantId, [id]), itemCountsByGroup(db, tenantId, [id])])
  return toGroup(row, modifiers, itemCounts)
}

async function openGroup(db: Db, tenantId: string, id: string, version: number, allowArchived = false): Promise<ModifierGroupRow> {
  const group = await repo.findGroup(db, tenantId, id)
  if (!group) throw modifierGroupNotFound()
  if (group.version !== version) throw modifierGroupChanged()
  if (!allowArchived && group.status !== 'active') throw modifierGroupArchived()
  return group
}

async function openModifier(db: Db, tenantId: string, groupId: string, modifierId: string): Promise<ModifierRow> {
  const modifier = await repo.findModifier(db, tenantId, groupId, modifierId)
  if (!modifier) throw modifierNotFound()
  return modifier
}

/** The rules as they would be after the change. */
async function currentState(db: Db, tenantId: string, group: Pick<ModifierGroupRow, 'id' | 'minSelect' | 'maxSelect'>): Promise<SelectionState> {
  const active = (await repo.modifiersOf(db, tenantId, [group.id])).filter(m => m.status === 'active')
  return { minSelect: group.minSelect, maxSelect: group.maxSelect, active: active.length, defaults: active.filter(m => m.isDefault).length }
}

function ensureSelection(state: SelectionState) {
  const problem = selectionProblem(state)
  if (problem) throw selectionRules(problem)
}

const RULES_CHANGED = { field: 'modifiers', message: 'The add-ons changed while saving, so the selection rules no longer fit. Reload the group and try again.' }

const audit = (db: Db, actor: Actor, action: string, groupId: string, metadata: Record<string, unknown>) =>
  auditStatement(db, actor, { action: `menu.modifier_group.${action}`, targetType: 'menu_modifier_group', targetId: groupId, metadata })

/**
 * Runs a write on one group. A unique-index failure is `onNameTaken()`. A failed guard is either the
 * group changed meanwhile (its version moved) or the selection rules no longer fit.
 */
async function runGroupBatch(db: Db, tenantId: string, groupId: string, version: number, statements: Statement[], onNameTaken: () => Error, onGuard: () => Error = () => selectionRules(RULES_CHANGED)) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isUniqueViolation(error)) throw onNameTaken()
    if (!isStaleWrite(error)) throw error
    const current = await repo.findGroup(db, tenantId, groupId)
    throw current?.version === version ? onGuard() : modifierGroupChanged()
  }
}

export async function listModifierGroups(db: Db, tenantId: string, query: ModifierGroupListQuery): Promise<ModifierGroup[]> {
  const groups = await repo.listGroups(db, tenantId, query.status)
  const ids = groups.map(g => g.id)
  const [modifiers, itemCounts] = await Promise.all([repo.modifiersOf(db, tenantId, ids), itemCountsByGroup(db, tenantId, ids)])
  return groups.map(group => toGroup(group, modifiers, itemCounts))
}

export async function getModifierGroup(db: Db, tenantId: string, id: string): Promise<ModifierGroup> {
  return loadGroup(db, tenantId, id)
}

export async function createModifierGroup(db: Db, actor: Actor, input: CreateModifierGroupInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  ensureSelection({ minSelect: input.minSelect, maxSelect: input.maxSelect, active: input.modifiers.length, defaults: input.modifiers.filter(m => m.isDefault).length })
  const id = newId()
  const now = new Date()
  const statements: Statement[] = [
    repo.insertGroupStatement(db, { id, tenantId, name: input.name, minSelect: input.minSelect, maxSelect: input.maxSelect, now }),
    // After the insert, so two creates at once can't both take the last place (D310).
    requireAtMost(db, repo.groupCount(db, tenantId), MAX_MODIFIER_GROUPS),
    ...repo.insertModifiersStatements(db, input.modifiers.map((m, i) => ({ id: newId(), tenantId, groupId: id, name: m.name, priceDeltaMinor: m.priceDeltaMinor, isDefault: m.isDefault, sortOrder: i + 1 })), now),
    audit(db, actor, 'create', id, { modifiers: input.modifiers.length }),
  ]
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    // Add-on names are unique within the request (the schema), so only the group's name can clash.
    if (isUniqueViolation(error)) throw modifierGroupNameTaken(input.name)
    if (isStaleWrite(error)) throw modifierGroupLimit()
    throw error
  }
  return loadGroup(db, tenantId, id)
}

/** Renames the group or changes its selection rules (checked against its active add-ons). */
export async function updateModifierGroup(db: Db, actor: Actor, id: string, input: UpdateModifierGroupInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, id, input.version)
  const changes = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.minSelect !== undefined && { minSelect: input.minSelect }),
    ...(input.maxSelect !== undefined && { maxSelect: input.maxSelect }),
  }
  ensureSelection(await currentState(db, tenantId, { ...group, ...changes }))
  await runGroupBatch(db, tenantId, id, input.version, [
    repo.touchGroupStatement(db, tenantId, id, input.version, new Date(), changes),
    requireOneChange(db),
    repo.requireSelectionRules(db, tenantId, id),
    audit(db, actor, 'update', id, { fields: Object.keys(changes) }),
  ], () => modifierGroupNameTaken(input.name ?? group.name))
  return loadGroup(db, tenantId, id)
}

export async function archiveModifierGroup(db: Db, actor: Actor, id: string, input: ModifierVersionInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  await openGroup(db, tenantId, id, input.version)
  await runGroupBatch(db, tenantId, id, input.version, [
    repo.touchGroupStatement(db, tenantId, id, input.version, new Date(), { status: 'archived' }),
    requireOneChange(db),
    audit(db, actor, 'archive', id, {}),
  ], () => modifierGroupChanged())
  return loadGroup(db, tenantId, id)
}

export async function restoreModifierGroup(db: Db, actor: Actor, id: string, input: ModifierVersionInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, id, input.version, true)
  if (group.status !== 'archived') throw modifierNotArchived('group')
  await runGroupBatch(db, tenantId, id, input.version, [
    repo.touchGroupStatement(db, tenantId, id, input.version, new Date(), { status: 'active' }, true),
    requireOneChange(db),
    audit(db, actor, 'restore', id, {}),
  ], () => modifierGroupNameTaken(group.name))
  return loadGroup(db, tenantId, id)
}

/**
 * Deletes an archived group and its add-ons for good (D200), only while no item (archived ones too)
 * offers it or prices one of its add-ons: checked first for the refusal and again in the batch.
 */
export async function deleteModifierGroup(db: Db, actor: Actor, id: string, input: ModifierVersionInput): Promise<void> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, id, input.version, true)
  if (group.status !== 'archived') throw modifierGroupArchivedFirst()
  if (group.deleteBlocker) throw modifierInUse('group')
  await runGroupBatch(db, tenantId, id, input.version, [
    ...repo.deleteGroupStatements(db, tenantId, id, input.version),
    requireOneChange(db),
    audit(db, actor, 'delete', id, { name: group.name }),
  ], () => modifierGroupChanged(), () => modifierInUse('group'))
}

export async function addModifier(db: Db, actor: Actor, groupId: string, input: AddModifierInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, groupId, input.version)
  const state = await currentState(db, tenantId, group)
  ensureSelection({ ...state, active: state.active + 1, defaults: state.defaults + (input.isDefault ? 1 : 0) })
  const now = new Date()
  const modifierId = newId()
  await runGroupBatch(db, tenantId, groupId, input.version, [
    repo.touchGroupStatement(db, tenantId, groupId, input.version, now),
    requireOneChange(db),
    ...repo.insertModifiersStatements(db, [{ id: modifierId, tenantId, groupId, name: input.name, priceDeltaMinor: input.priceDeltaMinor, isDefault: input.isDefault, sortOrder: await repo.nextModifierOrder(db, tenantId, groupId) }], now),
    repo.requireSelectionRules(db, tenantId, groupId),
    audit(db, actor, 'modifier.add', groupId, { modifierId, priceDeltaMinor: input.priceDeltaMinor }),
  ], () => modifierNameTaken(input.name))
  return loadGroup(db, tenantId, groupId)
}

/** Renames an add-on, changes its default price, or whether it's pre-selected. */
export async function updateModifier(db: Db, actor: Actor, groupId: string, modifierId: string, input: UpdateModifierInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, groupId, input.version)
  const modifier = await openModifier(db, tenantId, groupId, modifierId)
  if (modifier.status !== 'active') throw modifierArchived()
  const changes = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.priceDeltaMinor !== undefined && { priceDeltaMinor: input.priceDeltaMinor }),
    ...(input.isDefault !== undefined && { isDefault: input.isDefault }),
  }
  const state = await currentState(db, tenantId, group)
  ensureSelection({ ...state, defaults: state.defaults - (modifier.isDefault ? 1 : 0) + ((changes.isDefault ?? modifier.isDefault) ? 1 : 0) })
  const now = new Date()
  await runGroupBatch(db, tenantId, groupId, input.version, [
    repo.touchGroupStatement(db, tenantId, groupId, input.version, now),
    requireOneChange(db),
    repo.updateModifierStatement(db, tenantId, groupId, modifierId, changes, now),
    repo.requireSelectionRules(db, tenantId, groupId),
    audit(db, actor, 'modifier.update', groupId, { modifierId, fields: Object.keys(changes), ...(changes.priceDeltaMinor !== undefined && { from: modifier.priceDeltaMinor, to: changes.priceDeltaMinor }) }),
  ], () => modifierNameTaken(input.name ?? modifier.name))
  return loadGroup(db, tenantId, groupId)
}

export async function archiveModifier(db: Db, actor: Actor, groupId: string, modifierId: string, input: ModifierVersionInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, groupId, input.version)
  const modifier = await openModifier(db, tenantId, groupId, modifierId)
  if (modifier.status !== 'active') throw modifierArchived()
  const state = await currentState(db, tenantId, group)
  ensureSelection({ ...state, active: state.active - 1, defaults: state.defaults - (modifier.isDefault ? 1 : 0) })
  const now = new Date()
  await runGroupBatch(db, tenantId, groupId, input.version, [
    repo.touchGroupStatement(db, tenantId, groupId, input.version, now),
    requireOneChange(db),
    repo.updateModifierStatement(db, tenantId, groupId, modifierId, { status: 'archived' }, now),
    repo.requireSelectionRules(db, tenantId, groupId),
    audit(db, actor, 'modifier.archive', groupId, { modifierId }),
  ], () => modifierGroupChanged())
  return loadGroup(db, tenantId, groupId)
}

/**
 * Deletes an archived add-on of an active group for good (D200), only while no item (archived ones
 * too) has its own price for it. The group's version is the lock, as for every add-on write.
 */
export async function deleteModifier(db: Db, actor: Actor, groupId: string, modifierId: string, input: ModifierVersionInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  await openGroup(db, tenantId, groupId, input.version)
  const modifier = await openModifier(db, tenantId, groupId, modifierId)
  if (modifier.status !== 'archived') throw modifierNotArchived('add-on')
  if (modifier.deleteBlocker) throw modifierInUse('add-on')
  await runGroupBatch(db, tenantId, groupId, input.version, [
    repo.touchGroupStatement(db, tenantId, groupId, input.version, new Date()),
    requireOneChange(db),
    repo.deleteModifierStatement(db, tenantId, groupId, modifierId),
    requireOneChange(db),
    audit(db, actor, 'modifier.delete', groupId, { modifierId, name: modifier.name }),
  ], () => modifierGroupChanged(), () => modifierInUse('add-on'))
  return loadGroup(db, tenantId, groupId)
}

/** Restores an add-on at the end of the group. */
export async function restoreModifier(db: Db, actor: Actor, groupId: string, modifierId: string, input: ModifierVersionInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  const group = await openGroup(db, tenantId, groupId, input.version)
  const modifier = await openModifier(db, tenantId, groupId, modifierId)
  if (modifier.status !== 'archived') throw modifierNotArchived('add-on')
  const state = await currentState(db, tenantId, group)
  ensureSelection({ ...state, active: state.active + 1, defaults: state.defaults + (modifier.isDefault ? 1 : 0) })
  const now = new Date()
  await runGroupBatch(db, tenantId, groupId, input.version, [
    repo.touchGroupStatement(db, tenantId, groupId, input.version, now),
    requireOneChange(db),
    repo.updateModifierStatement(db, tenantId, groupId, modifierId, { status: 'active', sortOrder: await repo.nextModifierOrder(db, tenantId, groupId) }, now),
    repo.requireSelectionRules(db, tenantId, groupId),
    audit(db, actor, 'modifier.restore', groupId, { modifierId }),
  ], () => modifierNameTaken(modifier.name))
  return loadGroup(db, tenantId, groupId)
}

export async function reorderModifiers(db: Db, actor: Actor, groupId: string, input: ReorderModifiersInput): Promise<ModifierGroup> {
  const { tenantId } = actor
  await openGroup(db, tenantId, groupId, input.version)
  const active = (await repo.modifiersOf(db, tenantId, [groupId])).filter(m => m.status === 'active').map(m => m.id)
  if (active.length !== input.modifierIds.length || input.modifierIds.some(id => !active.includes(id))) throw modifiersChanged()
  const now = new Date()
  await runGroupBatch(db, tenantId, groupId, input.version, [
    repo.touchGroupStatement(db, tenantId, groupId, input.version, now),
    requireOneChange(db),
    ...input.modifierIds.map((modifierId, i) => repo.updateModifierStatement(db, tenantId, groupId, modifierId, { sortOrder: i + 1 }, now)),
    audit(db, actor, 'modifier.reorder', groupId, { order: input.modifierIds }),
  ], () => modifierGroupChanged())
  return loadGroup(db, tenantId, groupId)
}
