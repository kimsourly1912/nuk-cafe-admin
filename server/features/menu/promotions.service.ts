import type { CreatePromotionInput, Discount, Promotion, PromotionStatus, PromotionVersionInput, UpdatePromotionInput } from '#shared/contracts/menu-promotions'
import { discountLabel } from '#shared/contracts/menu-promotions'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import type { Actor } from '#server/features/identity'
import { planOf } from '#server/features/plans'
import type { CafePlan } from '#server/features/plans'
import { auditStatement, withIdempotency } from '#server/features/platform'
import type { PosterUrls } from '#server/features/media'
import { attachStatements, mediaNotAvailable, posterUrls, releaseStatement } from '#server/features/media'
import { cafeToday, listBranchOptions } from '#server/features/branches'
import { promotionChanged, promotionDatesPassed, promotionEnded, promotionNotDraft, promotionNotFound, promotionNotPublished, promotionTargetNotAvailable } from './promotions.errors'
import * as repo from './promotions.repository'
import type { PromotionLinks, PromotionRow, PromotionValues } from './promotions.repository'
import type { LivePromotion } from './promotions.rules'
import { promotionPhase } from './promotions.rules'

/**
 * Promotions (M1, D163): a discount on part of the menu, or all of it, between two dates. The
 * admin's library and its writes; the menu applies the running ones (`runningAt`, then
 * `applyPromotions`). `version` is the lock for the promotion and its links: the form saves them
 * together. Drafts are deleted; a published promotion is ended, and stays as it ran (orders name it).
 */

const discountOf = (row: Pick<PromotionRow, 'discountKind' | 'percent' | 'amountMinor'>): Discount =>
  row.discountKind === 'percent' ? { kind: 'percent', percent: row.percent! } : { kind: 'amount', amountMinor: row.amountMinor! }

function toPromotion(row: PromotionRow, links: PromotionLinks, posters: Map<string, PosterUrls>, today: string): Promotion {
  const discount = discountOf(row)
  const poster = row.posterAssetId ? posters.get(row.posterAssetId) : undefined
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    phase: promotionPhase(row, today),
    discount,
    label: discountLabel(discount),
    scope: row.scope,
    items: links.items.get(row.id) ?? [],
    categories: links.categories.get(row.id) ?? [],
    branches: links.branches.get(row.id) ?? [],
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    poster: row.posterAssetId && poster ? { id: row.posterAssetId, ...poster } : null,
    endedAt: row.endedAt ? toIso(row.endedAt) : null,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }
}

async function toPromotions(db: Db, tenantId: string, rows: PromotionRow[], now: Date): Promise<Promotion[]> {
  const [links, posters, today] = await Promise.all([
    repo.linksOf(db, tenantId, rows.map(row => row.id)),
    posterUrls(db, tenantId, rows.flatMap(row => row.posterAssetId ? [row.posterAssetId] : [])),
    cafeToday(db, tenantId, now),
  ])
  return rows.map(row => toPromotion(row, links, posters, today))
}

async function loadPromotion(db: Db, tenantId: string, id: string, now = new Date()): Promise<Promotion> {
  const row = await repo.findPromotion(db, tenantId, id)
  if (!row) throw promotionNotFound()
  return (await toPromotions(db, tenantId, [row], now))[0]!
}

/** The promotion, checked: the tenant's, at the version read, and not ended. */
async function openPromotion(db: Db, tenantId: string, id: string, version: number): Promise<PromotionRow> {
  const row = await repo.findPromotion(db, tenantId, id)
  if (!row) throw promotionNotFound()
  if (row.version !== version) throw promotionChanged()
  if (row.status === 'ended') throw promotionEnded()
  return row
}

type Fields = Omit<CreatePromotionInput, 'publish'>

/** The items and categories a write names, and those it may keep though archived. */
interface Targets {
  itemIds: string[]
  categoryIds: string[]
  kept: Set<string>
}

/** Every item still sells (not archived) and every category is active, all of this cafe's, but what's `kept`. */
async function checkTargets(db: Db, tenantId: string, targets: Targets) {
  const { itemIds, categoryIds } = checkedIds(targets)
  const [liveItems, activeCategories] = await Promise.all([
    repo.liveItemIds(db, tenantId, itemIds),
    repo.activeCategoryIds(db, tenantId, categoryIds),
  ])
  const missingItem = targets.itemIds.findIndex(id => !targets.kept.has(id) && !liveItems.has(id))
  if (missingItem >= 0) throw promotionTargetNotAvailable('itemIds', missingItem)
  const missingCategory = targets.categoryIds.findIndex(id => !targets.kept.has(id) && !activeCategories.has(id))
  if (missingCategory >= 0) throw promotionTargetNotAvailable('categoryIds', missingCategory)
}

const checkedIds = (targets: Targets) => ({
  itemIds: targets.itemIds.filter(id => !targets.kept.has(id)),
  categoryIds: targets.categoryIds.filter(id => !targets.kept.has(id)),
})

const idsOf = (list: Map<string, { id: string }[]>, promotionId: string) => (list.get(promotionId) ?? []).map(ref => ref.id)

/**
 * The links to save, checked: every item still sells, every category and branch is active, all of
 * this cafe's. What the promotion (`current`) already named may stay though archived (the database
 * keeps it the tenant's), except that a draft being published (`goesLive`) must name only items and
 * categories that still sell. The whole menu names none.
 */
async function checkedLinks(db: Db, tenantId: string, input: Fields, current?: { id: string, links: PromotionLinks, goesLive: boolean }) {
  const oldBranches = new Set(current && idsOf(current.links.branches, current.id))
  const targets: Targets = {
    itemIds: input.scope === 'menu' ? [] : input.itemIds,
    categoryIds: input.scope === 'menu' ? [] : input.categoryIds,
    kept: new Set(current && !current.goesLive ? [...idsOf(current.links.items, current.id), ...idsOf(current.links.categories, current.id)] : []),
  }
  const [branches] = await Promise.all([listBranchOptions(db, tenantId), checkTargets(db, tenantId, targets)])
  const activeBranches = new Set(branches.map(b => b.id))
  const missingBranch = input.branchIds.findIndex(id => !oldBranches.has(id) && !activeBranches.has(id))
  if (missingBranch >= 0) throw promotionTargetNotAvailable('branchIds', missingBranch)
  return { targets, branchIds: input.branchIds }
}

const valuesOf = (input: Fields): PromotionValues => ({
  name: input.name,
  description: input.description,
  discountKind: input.discount.kind,
  percent: input.discount.kind === 'percent' ? input.discount.percent : null,
  amountMinor: input.discount.kind === 'amount' ? input.discount.amountMinor : null,
  scope: input.scope,
  startsOn: input.startsOn,
  endsOn: input.endsOn,
  posterAssetId: input.posterId,
})

/** A published promotion must still have a day to run. */
async function checkRunsAgain(db: Db, tenantId: string, endsOn: string | null, now: Date) {
  if (endsOn !== null && endsOn < await cafeToday(db, tenantId, now)) throw promotionDatesPassed()
}

const audit = (db: Db, actor: Actor, action: string, id: string, metadata: Record<string, unknown>) =>
  auditStatement(db, actor, { action: `menu.promotion.${action}`, targetType: 'menu_promotion', targetId: id, metadata })

/** What a write's guards were about, besides the promotion's version. */
interface Guarded {
  targets?: Targets
  posterId?: string | null
}

/** Why a guard stopped a write that found the promotion as it was read: an item or category archived meanwhile, or the new poster gone. */
async function guardRefusal(db: Db, tenantId: string, guarded: Guarded): Promise<never> {
  if (guarded.targets) await checkTargets(db, tenantId, guarded.targets)
  throw guarded.posterId ? mediaNotAvailable('posterId') : promotionChanged()
}

/**
 * Runs a write on one promotion (`target`: the one read). A failed guard is the promotion changed
 * meanwhile (deleted, ended, or its version moved), or else what else the write needed (`guarded`).
 */
async function runPromotionBatch(db: Db, tenantId: string, target: { id: string, version: number }, statements: Statement[], guarded: Guarded = {}) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    const current = await repo.findPromotion(db, tenantId, target.id)
    if (!current) throw promotionNotFound()
    if (current.status === 'ended') throw promotionEnded()
    if (current.version !== target.version) throw promotionChanged()
    await guardRefusal(db, tenantId, guarded)
  }
}

export async function listPromotions(db: Db, tenantId: string, now = new Date()): Promise<Promotion[]> {
  return toPromotions(db, tenantId, await repo.listPromotions(db, tenantId), now)
}

export function getPromotion(db: Db, tenantId: string, id: string, now = new Date()): Promise<Promotion> {
  return loadPromotion(db, tenantId, id, now)
}

/**
 * Adds a promotion (header `Idempotency-Key`: a retry after a lost answer gets the promotion
 * already made, as it is now, never a second one).
 */
export async function createPromotion(db: Db, actor: Actor, input: CreatePromotionInput, key: string, now = new Date()): Promise<Promotion> {
  const { publish, ...fields } = input
  const scope = { tenantId: actor.tenantId, actorId: actor.userId, operation: 'menu.promotion.create', key }
  let targets: Targets | undefined
  async function work() {
    const links = await checkedLinks(db, actor.tenantId, fields)
    targets = links.targets
    if (publish) await checkRunsAgain(db, actor.tenantId, fields.endsOn, now)
    const id = newId()
    const status: PromotionStatus = publish ? 'published' : 'draft'
    return {
      statements: [
        repo.insertPromotionStatement(db, { id, tenantId: actor.tenantId, status, now, ...valuesOf(fields) }),
        ...repo.sellableGuards(db, actor.tenantId, checkedIds(links.targets)),
        ...repo.replaceLinksStatements(db, actor.tenantId, id, { ...links.targets, branchIds: links.branchIds }),
        ...(fields.posterId ? await attachStatements(db, actor.tenantId, fields.posterId, 'posterId') : []),
        audit(db, actor, 'create', id, { status, discount: fields.discount, scope: fields.scope, startsOn: fields.startsOn, endsOn: fields.endsOn }),
      ],
      response: { id },
    }
  }
  let created: { response: { id: string } }
  try {
    created = await withIdempotency(db, scope, input, work, { now })
  }
  catch (error) {
    // The same request may have committed while this one was checked: its poster then reads as in
    // use. That's the promotion already made, not a refusal.
    const replayed = await withIdempotency(db, scope, input, work, { replayOnly: () => error as Error, now }).catch((refusal: unknown) => {
      if (!isStaleWrite(refusal)) throw refusal
    })
    created = replayed ?? await guardRefusal(db, actor.tenantId, { targets, posterId: fields.posterId })
  }
  return loadPromotion(db, actor.tenantId, created.response.id, now)
}

/**
 * Replaces a draft or published promotion (an ended one stays as it ran). `publish` publishes a
 * draft in the same write. The menu shows the new prices at once; a checkout that saw the old ones
 * is told the prices changed (D99).
 */
export async function updatePromotion(db: Db, actor: Actor, id: string, input: UpdatePromotionInput, now = new Date()): Promise<Promotion> {
  const { publish, version, ...fields } = input
  const current = await openPromotion(db, actor.tenantId, id, version)
  const status: PromotionStatus = current.status === 'draft' && !publish ? 'draft' : 'published'
  const goesLive = status !== current.status
  const { targets, branchIds } = await checkedLinks(db, actor.tenantId, fields, { id, links: await repo.linksOf(db, actor.tenantId, [id]), goesLive })
  if (status === 'published') await checkRunsAgain(db, actor.tenantId, fields.endsOn, now)
  const posterChanging = fields.posterId !== current.posterAssetId
  await runPromotionBatch(db, actor.tenantId, { id, version }, [
    repo.touchPromotionStatement(db, actor.tenantId, id, version, [current.status], now, { ...valuesOf(fields), status }),
    requireOneChange(db),
    ...repo.sellableGuards(db, actor.tenantId, checkedIds(targets)),
    ...repo.replaceLinksStatements(db, actor.tenantId, id, { ...targets, branchIds }),
    ...(posterChanging && current.posterAssetId ? [releaseStatement(db, actor.tenantId, current.posterAssetId)] : []),
    ...(posterChanging && fields.posterId ? await attachStatements(db, actor.tenantId, fields.posterId, 'posterId') : []),
    audit(db, actor, goesLive ? 'publish' : 'update', id, { discount: fields.discount, scope: fields.scope, startsOn: fields.startsOn, endsOn: fields.endsOn }),
  ], { targets, posterId: posterChanging ? fields.posterId : null })
  return loadPromotion(db, actor.tenantId, id, now)
}

/** A draft goes live on its start date (at once if that's today or earlier), if everything it names still sells. */
export async function publishPromotion(db: Db, actor: Actor, id: string, input: PromotionVersionInput, now = new Date()): Promise<Promotion> {
  const current = await openPromotion(db, actor.tenantId, id, input.version)
  if (current.status !== 'draft') return loadPromotion(db, actor.tenantId, id, now)
  await checkRunsAgain(db, actor.tenantId, current.endsOn, now)
  const links = await repo.linksOf(db, actor.tenantId, [id])
  const targets: Targets = { itemIds: idsOf(links.items, id), categoryIds: idsOf(links.categories, id), kept: new Set() }
  await runPromotionBatch(db, actor.tenantId, { id, version: input.version }, [
    repo.touchPromotionStatement(db, actor.tenantId, id, input.version, ['draft'], now, { status: 'published' }),
    requireOneChange(db),
    ...repo.sellableGuards(db, actor.tenantId, checkedIds(targets)),
    audit(db, actor, 'publish', id, {}),
  ], { targets })
  return loadPromotion(db, actor.tenantId, id, now)
}

/** Stops a published promotion now (scheduled or live): prices go back at once. */
export async function endPromotion(db: Db, actor: Actor, id: string, input: PromotionVersionInput, now = new Date()): Promise<Promotion> {
  const current = await openPromotion(db, actor.tenantId, id, input.version)
  if (current.status !== 'published') throw promotionNotPublished()
  await runPromotionBatch(db, actor.tenantId, { id, version: input.version }, [
    repo.touchPromotionStatement(db, actor.tenantId, id, input.version, ['published'], now, { status: 'ended', endedAt: now }),
    requireOneChange(db),
    audit(db, actor, 'end', id, {}),
  ])
  return loadPromotion(db, actor.tenantId, id, now)
}

/** Deletes a draft (no customer ever saw it); its poster is released. */
export async function deletePromotion(db: Db, actor: Actor, id: string, input: PromotionVersionInput): Promise<void> {
  const current = await openPromotion(db, actor.tenantId, id, input.version)
  if (current.status !== 'draft') throw promotionNotDraft()
  await runPromotionBatch(db, actor.tenantId, { id, version: input.version }, [
    repo.deleteDraftStatement(db, actor.tenantId, id, input.version),
    requireOneChange(db),
    ...(current.posterAssetId ? [releaseStatement(db, actor.tenantId, current.posterAssetId)] : []),
    audit(db, actor, 'delete', id, { name: current.name }),
  ])
}

/**
 * The promotions running at `branchId` on `today` (that branch's date), as pricing needs them; none
 * when the cafe's plan at `now` doesn't include them (D328). They stay saved, and run again after a
 * renewal. The plan is read only when a promotion would run and the caller hasn't read it (`known`).
 * It is answered whenever it decided, also when it left the promotions out: an order's batch requires it.
 */
export async function runningAt(db: Db, tenantId: string, branchId: string, today: string, now: Date, known?: CafePlan): Promise<{ promotions: LivePromotion[], plan?: CafePlan }> {
  const rows = await repo.runningPromotions(db, tenantId, branchId, today)
  if (!rows.length) return { promotions: [], plan: known }
  const plan = known ?? await planOf(db, tenantId, now)
  if (!plan.features.includes('promotions')) return { promotions: [], plan }
  const ids = rows.map(row => row.id)
  const [targets, posters] = await Promise.all([
    repo.targetIdsOf(db, tenantId, ids),
    posterUrls(db, tenantId, rows.flatMap(row => row.posterAssetId ? [row.posterAssetId] : [])),
  ])
  const promotions = rows.map(row => ({
    id: row.id,
    name: row.name,
    description: row.description,
    discount: discountOf(row),
    scope: row.scope,
    itemIds: new Set(targets.items.get(row.id)),
    categoryIds: new Set(targets.categories.get(row.id)),
    endsOn: row.endsOn,
    poster: row.posterAssetId ? posters.get(row.posterAssetId) ?? null : null,
  }))
  return { promotions, plan }
}
