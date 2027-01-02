import type { CopyMenuDesignInput, CreateMenuDesignInput, MenuDesign, MenuDesignContent, MenuDesignSummary, RenameMenuDesignInput, SaveMenuDesignInput } from '#shared/contracts/menu-designs'
import { MAX_MENU_DESIGNS } from '#shared/contracts/menu-designs'
import type { Db, Statement } from '#server/utils/batch'
import { requireAtMost, requireOneChange, runBatch } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { listBranchOptions } from '#server/features/branches'
import type { Actor } from '#server/features/identity'
import { menuIdsOfCafe } from '#server/features/menu'
import { auditStatement, withIdempotency } from '#server/features/platform'
import { designBranchNotAvailable, designChanged, designLimit, designMenuNotAvailable, designNotFound } from './menu-designs.errors'
import * as repo from './menu-designs.repository'
import type { DesignSummaryRow } from './menu-designs.repository'
import { menuIdsIn } from './menu-designs.rules'

/**
 * Menu Studio's designs (D346). The contract has checked the content; here it's checked against the
 * cafe: its branch and its menu. Every change names the version it read and is audited; the content
 * itself isn't in the audit, only how much there was.
 */

const toSummary = (row: DesignSummaryRow): MenuDesignSummary => ({
  id: row.id,
  name: row.name,
  branchId: row.branchId,
  branchName: row.branchName,
  size: row.size,
  palette: row.palette,
  template: row.template,
  version: row.version,
  createdAt: toIso(row.createdAt),
  updatedAt: toIso(row.updatedAt),
})

async function findOrThrow(db: Db, tenantId: string, id: string) {
  const row = await repo.findDesign(db, tenantId, id)
  if (!row) throw designNotFound()
  return row
}

/** The design, checked to be at the version read. */
async function openDesign(db: Db, tenantId: string, id: string, version: number) {
  const row = await findOrThrow(db, tenantId, id)
  if (row.version !== version) throw designChanged()
  return row
}

async function checkBranch(db: Db, tenantId: string, branchId: string) {
  if (!(await listBranchOptions(db, tenantId)).some(branch => branch.id === branchId)) throw designBranchNotAvailable()
}

/**
 * Every item and category is this cafe's. One that `stored` already names may stay though it was
 * deleted since: the page leaves it out, and the rest of the design must still save.
 */
async function checkMenu(db: Db, tenantId: string, design: MenuDesignContent, stored?: MenuDesignContent) {
  const known = new Set(stored && menuIdsIn(stored).map(({ id }) => id))
  const added = menuIdsIn(design).filter(({ id }) => !known.has(id))
  if (!added.length) return
  const ours = await menuIdsOfCafe(db, tenantId, added.map(({ id }) => id))
  const missing = added.find(({ id, kind }) => !(kind === 'item' ? ours.items : ours.categories).has(id))
  if (missing) throw designMenuNotAvailable(missing.path)
}

const sizeOf = (design: MenuDesignContent) => ({ size: design.size, template: design.template, things: design.things.length })

/** A new row with its audit entry, refused inside the batch when it would be one too many. */
function addStatements(db: Db, actor: Actor, row: { id: string, branchId: string, name: string, design: MenuDesignContent }, audit: { action: string, metadata?: Record<string, unknown> }): Statement[] {
  const { tenantId, userId } = actor
  return [
    repo.insertDesignStatement(db, { ...row, tenantId, userId, now: new Date() }),
    requireAtMost(db, repo.designCount(db, tenantId), MAX_MENU_DESIGNS),
    auditStatement(db, actor, { action: audit.action, targetType: 'menu_design', targetId: row.id, metadata: { name: row.name, ...sizeOf(row.design), ...audit.metadata } }),
  ]
}

// --- Reads ---

export async function listDesigns(db: Db, tenantId: string): Promise<MenuDesignSummary[]> {
  return (await repo.listDesigns(db, tenantId)).map(toSummary)
}

export async function getDesign(db: Db, tenantId: string, id: string): Promise<MenuDesign> {
  const row = await findOrThrow(db, tenantId, id)
  return { ...toSummary(row), design: row.design }
}

// --- Writes ---

/** A new design, once per key. Past the limit: `designLimit`, also when two creates race for the last place. */
export async function createDesign(db: Db, actor: Actor, input: CreateMenuDesignInput, key: string): Promise<MenuDesign> {
  const { tenantId, userId } = actor
  const { response } = await withIdempotency(db, { tenantId, actorId: userId, operation: 'menu_design.create', key }, input, async () => {
    const source = input.copyOf ? await repo.findDesign(db, tenantId, input.copyOf) : undefined
    await Promise.all([checkBranch(db, tenantId, input.branchId), checkMenu(db, tenantId, input.design, source?.design)])
    const id = newId()
    return { statements: addStatements(db, actor, { id, branchId: input.branchId, name: input.name, design: input.design }, { action: 'menu_design.create' }), response: { id } }
  }, { onStale: designLimit })
  return getDesign(db, tenantId, response.id)
}

export async function saveDesign(db: Db, actor: Actor, id: string, input: SaveMenuDesignInput): Promise<MenuDesignSummary> {
  const { tenantId, userId } = actor
  const current = await openDesign(db, tenantId, id, input.version)
  await Promise.all([
    // An archived branch may stay: the design was made there.
    input.branchId !== current.branchId && checkBranch(db, tenantId, input.branchId),
    checkMenu(db, tenantId, input.design, current.design),
  ])
  await runBatch(db, [
    repo.updateDesignStatement(db, { tenantId, id, version: input.version }, { branchId: input.branchId, design: input.design }, { userId, now: new Date() }),
    requireOneChange(db),
    auditStatement(db, actor, { action: 'menu_design.save', targetType: 'menu_design', targetId: id, metadata: { name: current.name, ...sizeOf(input.design) } }),
  ], designChanged)
  return toSummary(await findOrThrow(db, tenantId, id))
}

export async function renameDesign(db: Db, actor: Actor, id: string, input: RenameMenuDesignInput): Promise<MenuDesignSummary> {
  const { tenantId, userId } = actor
  const current = await openDesign(db, tenantId, id, input.version)
  await runBatch(db, [
    repo.updateDesignStatement(db, { tenantId, id, version: input.version }, { name: input.name }, { userId, now: new Date() }),
    requireOneChange(db),
    auditStatement(db, actor, { action: 'menu_design.rename', targetType: 'menu_design', targetId: id, metadata: { from: current.name, name: input.name } }),
  ], designChanged)
  return toSummary(await findOrThrow(db, tenantId, id))
}

/** The design as it was read, under a new name, once per key: a source changed since is a conflict. */
export async function copyDesign(db: Db, actor: Actor, id: string, input: CopyMenuDesignInput, key: string): Promise<MenuDesignSummary> {
  const { tenantId, userId } = actor
  const { response } = await withIdempotency(db, { tenantId, actorId: userId, operation: 'menu_design.copy', key }, { id, ...input }, async () => {
    const source = await openDesign(db, tenantId, id, input.version)
    const copyId = newId()
    return {
      statements: addStatements(db, actor, { id: copyId, branchId: source.branchId, name: input.name, design: source.design }, { action: 'menu_design.copy', metadata: { copyOf: id } }),
      response: { id: copyId },
    }
  }, { onStale: designLimit })
  return toSummary(await findOrThrow(db, tenantId, response.id))
}

export async function deleteDesign(db: Db, actor: Actor, id: string, input: { version: number }): Promise<void> {
  const { tenantId } = actor
  const current = await openDesign(db, tenantId, id, input.version)
  await runBatch(db, [
    repo.deleteDesignStatement(db, { tenantId, id, version: input.version }),
    requireOneChange(db),
    auditStatement(db, actor, { action: 'menu_design.delete', targetType: 'menu_design', targetId: id, metadata: { name: current.name } }),
  ], designChanged)
}
