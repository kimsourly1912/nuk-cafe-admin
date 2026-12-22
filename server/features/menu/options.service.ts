import type { AddOptionValueInput, CreateOptionSetInput, OptionSet, OptionSetListQuery, OptionVersionInput, RenameOptionSetInput, RenameOptionValueInput, ReorderOptionValuesInput } from '#shared/contracts/menu-options'
import { MAX_OPTION_SETS, MAX_OPTION_VALUES } from '#shared/contracts/menu-options'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireAtMost, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import type { Actor } from '#server/features/identity'
import { auditStatement } from '#server/features/platform'
import { lastOptionValue, optionInUse, optionNotArchived, optionSetArchived, optionSetArchivedFirst, optionSetChanged, optionSetLimit, optionSetNameTaken, optionSetNotFound, optionValueArchived, optionValueNameTaken, optionValueNotFound, optionValuesChanged, tooManyOptionValues } from './options.errors'
import { itemCountsBySet } from './items.repository'
import * as repo from './options.repository'
import type { OptionSetRow, OptionValueRow } from './options.repository'

/**
 * The Options library (docs/server/data-model.md → Menu, D44, D58). The set's `version` is the lock
 * for the set and its values: every write first moves it from the version read (or fails), so
 * concurrent edits of one set never interleave.
 */

function toOptionSet(row: OptionSetRow, values: OptionValueRow[], itemCounts: Map<string, number>): OptionSet {
  const own = values.filter(v => v.setId === row.id)
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    values: [...own.filter(v => v.status === 'active'), ...own.filter(v => v.status !== 'active')]
      .map(v => ({ id: v.id, name: v.name, sortOrder: v.sortOrder, status: v.status, deleteBlocker: v.deleteBlocker })),
    itemCount: itemCounts.get(row.id) ?? 0,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    deleteBlocker: row.deleteBlocker,
  }
}

async function loadSet(db: Db, tenantId: string, id: string): Promise<OptionSet> {
  const row = await repo.findSet(db, tenantId, id)
  if (!row) throw optionSetNotFound()
  const [values, itemCounts] = await Promise.all([repo.valuesOf(db, tenantId, [id]), itemCountsBySet(db, tenantId, [id])])
  return toOptionSet(row, values, itemCounts)
}

/** The set, checked: exists, at the version read, and active (unless restoring). */
async function openSet(db: Db, tenantId: string, id: string, version: number, allowArchived = false): Promise<OptionSetRow> {
  const set = await repo.findSet(db, tenantId, id)
  if (!set) throw optionSetNotFound()
  if (set.version !== version) throw optionSetChanged()
  if (!allowArchived && set.status !== 'active') throw optionSetArchived()
  return set
}

async function openValue(db: Db, tenantId: string, setId: string, valueId: string): Promise<OptionValueRow> {
  const value = await repo.findValue(db, tenantId, setId, valueId)
  if (!value) throw optionValueNotFound()
  return value
}

const audit = (db: Db, actor: Actor, action: string, setId: string, metadata: Record<string, unknown>) =>
  auditStatement(db, actor, { action: `menu.option_set.${action}`, targetType: 'menu_option_set', targetId: setId, metadata })

/**
 * Runs a write on one set. A unique-index failure is `onNameTaken()`. A failed guard is either the
 * set changed meanwhile (its version moved) or `onCountGuard()` (too few or too many values).
 */
async function runSetBatch(db: Db, tenantId: string, setId: string, version: number, statements: Statement[], onNameTaken: () => Error, onCountGuard: () => Error = optionSetChanged) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isUniqueViolation(error)) throw onNameTaken()
    if (!isStaleWrite(error)) throw error
    const current = await repo.findSet(db, tenantId, setId)
    throw current?.version === version ? onCountGuard() : optionSetChanged()
  }
}

export async function listOptionSets(db: Db, tenantId: string, query: OptionSetListQuery): Promise<OptionSet[]> {
  const sets = await repo.listSets(db, tenantId, query.status)
  const ids = sets.map(s => s.id)
  const [values, itemCounts] = await Promise.all([repo.valuesOf(db, tenantId, ids), itemCountsBySet(db, tenantId, ids)])
  return sets.map(set => toOptionSet(set, values, itemCounts))
}

export async function getOptionSet(db: Db, tenantId: string, id: string): Promise<OptionSet> {
  return loadSet(db, tenantId, id)
}

export async function createOptionSet(db: Db, actor: Actor, input: CreateOptionSetInput): Promise<OptionSet> {
  const { tenantId } = actor
  const id = newId()
  const now = new Date()
  const statements: Statement[] = [
    repo.insertSetStatement(db, { id, tenantId, name: input.name, now }),
    // After the insert, so two creates at once can't both take the last place (D310).
    requireAtMost(db, repo.setCount(db, tenantId), MAX_OPTION_SETS),
    ...repo.insertValuesStatements(db, input.values.map((name, i) => ({ id: newId(), tenantId, setId: id, name, sortOrder: i + 1 })), now),
    audit(db, actor, 'create', id, { values: input.values.length }),
  ]
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    // Value names are unique within the request (the schema), so only the set's name can clash.
    if (isUniqueViolation(error)) throw optionSetNameTaken(input.name)
    if (isStaleWrite(error)) throw optionSetLimit()
    throw error
  }
  return loadSet(db, tenantId, id)
}

export async function renameOptionSet(db: Db, actor: Actor, id: string, input: RenameOptionSetInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, id, input.version)
  await runSetBatch(db, tenantId, id, input.version, [
    repo.touchSetStatement(db, tenantId, id, input.version, new Date(), { name: input.name }),
    requireOneChange(db),
    audit(db, actor, 'rename', id, {}),
  ], () => optionSetNameTaken(input.name))
  return loadSet(db, tenantId, id)
}

/** Archiving hides the set from new use; its values and the item versions built on them stay. */
export async function archiveOptionSet(db: Db, actor: Actor, id: string, input: OptionVersionInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, id, input.version)
  await runSetBatch(db, tenantId, id, input.version, [
    repo.touchSetStatement(db, tenantId, id, input.version, new Date(), { status: 'archived' }),
    requireOneChange(db),
    audit(db, actor, 'archive', id, {}),
  ], () => optionSetChanged())
  return loadSet(db, tenantId, id)
}

export async function restoreOptionSet(db: Db, actor: Actor, id: string, input: OptionVersionInput): Promise<OptionSet> {
  const { tenantId } = actor
  const set = await openSet(db, tenantId, id, input.version, true)
  if (set.status !== 'archived') throw optionNotArchived('set')
  await runSetBatch(db, tenantId, id, input.version, [
    repo.touchSetStatement(db, tenantId, id, input.version, new Date(), { status: 'active' }, true),
    requireOneChange(db),
    audit(db, actor, 'restore', id, {}),
  ], () => optionSetNameTaken(set.name))
  return loadSet(db, tenantId, id)
}

/**
 * Deletes an archived set and its values for good (D200), only while no item (archived ones too)
 * uses the set or any of its values: checked first for the refusal and again in the batch.
 */
export async function deleteOptionSet(db: Db, actor: Actor, id: string, input: OptionVersionInput): Promise<void> {
  const { tenantId } = actor
  const set = await openSet(db, tenantId, id, input.version, true)
  if (set.status !== 'archived') throw optionSetArchivedFirst()
  if (set.deleteBlocker) throw optionInUse('set')
  await runSetBatch(db, tenantId, id, input.version, [
    ...repo.deleteSetStatements(db, tenantId, id, input.version),
    requireOneChange(db),
    audit(db, actor, 'delete', id, { name: set.name }),
  ], () => optionSetChanged(), () => optionInUse('set'))
}

/** A new value at the end of the set. Existing items don't change (they price it when they want it). */
export async function addOptionValue(db: Db, actor: Actor, setId: string, input: AddOptionValueInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, setId, input.version)
  const values = await repo.valuesOf(db, tenantId, [setId])
  if (values.filter(v => v.status === 'active').length >= MAX_OPTION_VALUES) throw tooManyOptionValues()
  const now = new Date()
  const valueId = newId()
  await runSetBatch(db, tenantId, setId, input.version, [
    repo.touchSetStatement(db, tenantId, setId, input.version, now),
    requireOneChange(db),
    ...repo.insertValuesStatements(db, [{ id: valueId, tenantId, setId, name: input.name, sortOrder: await repo.nextValueOrder(db, tenantId, setId) }], now),
    repo.requireActiveValueCount(db, tenantId, setId, MAX_OPTION_VALUES),
    audit(db, actor, 'value.add', setId, { valueId }),
  ], () => optionValueNameTaken(input.name), () => tooManyOptionValues())
  return loadSet(db, tenantId, setId)
}

export async function renameOptionValue(db: Db, actor: Actor, setId: string, valueId: string, input: RenameOptionValueInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, setId, input.version)
  const value = await openValue(db, tenantId, setId, valueId)
  if (value.status !== 'active') throw optionValueArchived()
  const now = new Date()
  await runSetBatch(db, tenantId, setId, input.version, [
    repo.touchSetStatement(db, tenantId, setId, input.version, now),
    requireOneChange(db),
    repo.updateValueStatement(db, tenantId, setId, valueId, { name: input.name }, now),
    audit(db, actor, 'value.rename', setId, { valueId }),
  ], () => optionValueNameTaken(input.name))
  return loadSet(db, tenantId, setId)
}

/** Archiving a value hides the item versions that use it (step 3.5); a set keeps at least one. */
export async function archiveOptionValue(db: Db, actor: Actor, setId: string, valueId: string, input: OptionVersionInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, setId, input.version)
  const value = await openValue(db, tenantId, setId, valueId)
  if (value.status !== 'active') throw optionValueArchived()
  const values = await repo.valuesOf(db, tenantId, [setId])
  if (values.filter(v => v.status === 'active').length <= 1) throw lastOptionValue()
  const now = new Date()
  await runSetBatch(db, tenantId, setId, input.version, [
    repo.touchSetStatement(db, tenantId, setId, input.version, now),
    requireOneChange(db),
    repo.updateValueStatement(db, tenantId, setId, valueId, { status: 'archived' }, now),
    repo.requireActiveValueCount(db, tenantId, setId, MAX_OPTION_VALUES),
    audit(db, actor, 'value.archive', setId, { valueId }),
  ], () => optionSetChanged(), () => lastOptionValue())
  return loadSet(db, tenantId, setId)
}

/**
 * Deletes an archived value of an active set for good (D200), only while no item version (archived
 * items and retired versions too) uses it. The set's version is the lock, as for every value write.
 */
export async function deleteOptionValue(db: Db, actor: Actor, setId: string, valueId: string, input: OptionVersionInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, setId, input.version)
  const value = await openValue(db, tenantId, setId, valueId)
  if (value.status !== 'archived') throw optionNotArchived('value')
  if (value.deleteBlocker) throw optionInUse('value')
  await runSetBatch(db, tenantId, setId, input.version, [
    repo.touchSetStatement(db, tenantId, setId, input.version, new Date()),
    requireOneChange(db),
    repo.deleteValueStatement(db, tenantId, setId, valueId),
    requireOneChange(db),
    audit(db, actor, 'value.delete', setId, { valueId, name: value.name }),
  ], () => optionSetChanged(), () => optionInUse('value'))
  return loadSet(db, tenantId, setId)
}

/** Restores a value at the end of the set. */
export async function restoreOptionValue(db: Db, actor: Actor, setId: string, valueId: string, input: OptionVersionInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, setId, input.version)
  const value = await openValue(db, tenantId, setId, valueId)
  if (value.status !== 'archived') throw optionNotArchived('value')
  const values = await repo.valuesOf(db, tenantId, [setId])
  if (values.filter(v => v.status === 'active').length >= MAX_OPTION_VALUES) throw tooManyOptionValues()
  const now = new Date()
  await runSetBatch(db, tenantId, setId, input.version, [
    repo.touchSetStatement(db, tenantId, setId, input.version, now),
    requireOneChange(db),
    repo.updateValueStatement(db, tenantId, setId, valueId, { status: 'active', sortOrder: await repo.nextValueOrder(db, tenantId, setId) }, now),
    repo.requireActiveValueCount(db, tenantId, setId, MAX_OPTION_VALUES),
    audit(db, actor, 'value.restore', setId, { valueId }),
  ], () => optionValueNameTaken(value.name), () => tooManyOptionValues())
  return loadSet(db, tenantId, setId)
}

/** Puts the set's active values in the given order; the list must be exactly those values. */
export async function reorderOptionValues(db: Db, actor: Actor, setId: string, input: ReorderOptionValuesInput): Promise<OptionSet> {
  const { tenantId } = actor
  await openSet(db, tenantId, setId, input.version)
  const active = (await repo.valuesOf(db, tenantId, [setId])).filter(v => v.status === 'active').map(v => v.id)
  if (active.length !== input.valueIds.length || input.valueIds.some(id => !active.includes(id))) throw optionValuesChanged()
  const now = new Date()
  await runSetBatch(db, tenantId, setId, input.version, [
    repo.touchSetStatement(db, tenantId, setId, input.version, now),
    requireOneChange(db),
    ...input.valueIds.map((valueId, i) => repo.updateValueStatement(db, tenantId, setId, valueId, { sortOrder: i + 1 }, now)),
    audit(db, actor, 'value.reorder', setId, { order: input.valueIds }),
  ], () => optionSetChanged())
  return loadSet(db, tenantId, setId)
}
