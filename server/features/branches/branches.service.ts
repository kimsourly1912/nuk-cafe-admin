import { captureSnapshotGuard } from '#server/utils/query'
import type { BranchCounts, BranchOpening, BranchOption, BranchPause, BranchSettings, CreateBranchInput, PauseBranchInput, PauseChoice, CreateTableInput, DiningTable, OrderTable, PublicBranch, PublicBranchListEntry, PublicTable, ScannedTable, TableListQuery, TableVersionInput, UpdateBranchSettingsInput, UpdateTableInput } from '#shared/contracts/branches'
import { MAX_BRANCH_TABLES, MAX_BRANCHES } from '#shared/contracts/branches'
import type { WeeklyWindow } from '#shared/contracts/common'
import { LAST_ORDERS_MINUTES } from '#shared/contracts/orders'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { notFound } from '#server/utils/errors'
import { toIso } from '#server/utils/time'
import { isInWindow, isKnownTimeZone, localDate, localTime, MINUTES_PER_WEEK, minutesUntilClosed, nextStart, sortWindows, windowsProblem } from '#server/utils/weekly-windows'
import type { Actor } from '#server/features/identity'
import type { IdempotencyScope, IdempotentWork } from '#server/features/platform'
import { auditStatement, withIdempotency } from '#server/features/platform'
import { locksOf, planChanged, planMoved, planOf, planRequired, requirePlanVersion } from '#server/features/plans'
import type { CafeLocks, CafePlan } from '#server/features/plans'
import { branchArchived, branchChanged, branchClosedNow, branchHoursProblem, branchLimit, branchLocked, branchNameTaken, branchNoClosingTime, branchNotFound, tableArchived, tableChanged, tableHasOrders, tableLabelTaken, tableLimit, tableNotArchived, tableNotFound, timezoneLocked, unknownTimezone } from './branches.errors'
import type { QrConfig } from './branches.qr'
import { isTokenShaped, tableQrUrl, tableToken, tokenHash } from './branches.qr'
import * as layoutRepo from './branches.layout.repository'
import * as repo from './branches.repository'
import type { BranchRow, TableRow } from './branches.repository'

/**
 * A tenant's branches (docs/server/data-model.md → Branches, D44, D91, D134). Every function names
 * the tenant (from the actor, or the request for public reads); another tenant's branch is "not
 * found". A new cafe comes with its first branch (D142); owners add more, at most `MAX_BRANCHES`
 * (D197). The admin edits their settings and hours (one `version` on the branch covers both) and
 * their dining tables (each with its own `version`). QR tokens: `branches.qr.ts`.
 */

export interface SeededBranch {
  id: string
  name: string
}

/**
 * The seed task's demo branch, only while no branch exists (so it runs safely on every deploy of a
 * disposable environment). Returns `null` when branches already exist.
 */
export async function seedDemoBranch(db: Db, tenantId: string, input: { timezone: string }): Promise<SeededBranch | null> {
  if (await repo.hasAnyBranch(db, tenantId)) return null
  const branch = { id: newId(), tenantId, name: 'Main branch', timezone: input.timezone, now: new Date() }
  await db.batch([repo.insertBranchStatement(db, branch)])
  return { id: branch.id, name: branch.name }
}

/**
 * A new cafe's first branch (the platform console, D142), as a statement for the caller's batch:
 * the cafe and its branch are saved together. An unknown time zone is refused here, before anything
 * is written.
 */
export function firstBranchStatement(db: Db, input: { tenantId: string, name: string, timezone: string, now: Date }): { id: string, statement: Statement } {
  if (!isKnownTimeZone(input.timezone)) throw unknownTimezone(input.timezone)
  const id = newId()
  return { id, statement: repo.insertBranchStatement(db, { id, ...input }) }
}

/** Active branches per cafe, for the platform console's usage numbers (D142); 0 when none. */
export async function activeBranchCounts(db: Db, tenantIds: string[]): Promise<Map<string, number>> {
  const rows = await repo.activeBranchCounts(db, tenantIds)
  return new Map(rows.map(row => [row.tenantId, row.total]))
}

/** How many active branches the cafe has, how many of them have opening hours, and their active tables. */
export async function branchCounts(db: Db, tenantId: string): Promise<BranchCounts> {
  const [branches, activeTables] = await Promise.all([repo.activeBranchHoursCounts(db, tenantId), repo.countActiveTables(db, tenantId)])
  return { ...branches, activeTables }
}

/** Active branches (id and name) by name. */
export async function listBranchOptions(db: Db, tenantId: string): Promise<{ id: string, name: string }[]> {
  return (await repo.listActiveBranches(db, tenantId)).map(({ id, name }) => ({ id, name }))
}

/** Active branches by name for the admin's pickers and lists, each with whether the plan locks it (D328). */
export async function listAdminBranchOptions(db: Db, tenantId: string, now = new Date()): Promise<BranchOption[]> {
  const [options, locked] = await Promise.all([listBranchOptions(db, tenantId), lockedBranchIds(db, tenantId, now)])
  return options.map(option => ({ ...option, locked: locked.has(option.id) }))
}

/**
 * The cafe's branches over its plan's limit now (D328): they take no new online orders, their counter
 * finishes what it has, and their settings are for reading. Worked out each time; nothing is stored.
 */
export async function lockedBranchIds(db: Db, tenantId: string, now = new Date()): Promise<ReadonlySet<string>> {
  return (await locksOf(db, tenantId, { branches: (await repo.branchesInAddedOrder(db, tenantId)).map(branch => branch.id) }, now)).branches
}

/** The cafe's active branches in the order the plan's limit counts them. */
export const branchesInAddedOrder = repo.branchesInAddedOrder

/** Refuses a change to a branch that is over the plan's limit: its settings and tables are for reading (D328). */
export async function requireUnlockedBranch(db: Db, tenantId: string, id: string, now = new Date()): Promise<void> {
  const branch = await repo.findAddedBranch(db, tenantId, id)
  // An unknown branch, or another cafe's, is the service's 404.
  if (!branch) return
  if ((await locksOf(db, tenantId, { branches: branch.addedUpTo }, now)).branches.has(id)) throw branchLocked()
}

/** A branch and its clock (its time zone): what another feature needs to date its work. */
export interface BranchClock {
  id: string
  name: string
  timeZone: string
}

/** The cafe's branch, archived or not, with its clock; `undefined` for another cafe's or an unknown id. */
export async function findBranchClock(db: Db, tenantId: string, id: string): Promise<BranchClock | undefined> {
  const branch = await repo.findBranch(db, tenantId, id)
  return branch && { id: branch.id, name: branch.name, timeZone: branch.timezone }
}

/** The cafe's active branches by name, each with its clock. */
export async function listActiveBranchClocks(db: Db, tenantId: string): Promise<BranchClock[]> {
  return (await repo.listActiveBranches(db, tenantId)).map(branch => ({ id: branch.id, name: branch.name, timeZone: branch.timezone }))
}

/** Open by these hours at the branch's local time, or when it opens. */
function openingAt(hours: WeeklyWindow[], at: ReturnType<typeof localTime>): BranchOpening {
  const openNow = hours.some(window => isInWindow(window, at))
  const closesInMinutes = openNow ? minutesUntilClosed(hours, at) : null
  return {
    openNow,
    closesInMinutes: closesInMinutes === MINUTES_PER_WEEK ? null : closesInMinutes,
    nextOpening: openNow ? null : nextStart(hours, at),
  }
}

/** Whether the branch is open at `now`, for a caller that already has its clock (the counter's queue). */
export async function getBranchOpening(db: Db, tenantId: string, branch: Pick<BranchClock, 'id' | 'timeZone'>, now: Date): Promise<BranchOpening> {
  return openingAt(await repo.hoursOf(db, tenantId, branch.id), localTime(now, branch.timeZone))
}

/** The branch as customers see it at `now`: open by its hours on its own clock, or when it opens. `locked`: it takes no online orders (D328). */
function toPublicBranch(branch: BranchRow, hours: WeeklyWindow[], now: Date, locked: boolean): PublicBranch {
  const at = localTime(now, branch.timezone)
  const { openNow, closesInMinutes, nextOpening: opensNext } = openingAt(hours, at)
  const pausedUntil = openNow ? activePause(branch, now) : null
  let nextOpening = opensNext
  // A pause ending during the last 15 minutes leaves no time to place an order.
  const pausedThroughCutoff = pausedUntil !== null && closesInMinutes !== null
    && Date.parse(pausedUntil) >= minuteStart(now) + (closesInMinutes - LAST_ORDERS_MINUTES) * 60_000
  if (pausedThroughCutoff && closesInMinutes !== null) {
    // Skip adjacent windows. Keep the offset relative to today, including overnight hours.
    nextOpening = nextStart(hours, { weekday: at.weekday, minute: at.minute + closesInMinutes })
  }
  return {
    id: branch.id,
    name: branch.name,
    address: branch.address ?? null,
    phone: branch.phone ?? null,
    timezone: branch.timezone,
    openNow,
    closesInMinutes,
    nextOpening,
    pausedUntil,
    ...(pausedThroughCutoff && { pausedThroughCutoff: true }),
    ...(locked && { onlineOrdersOff: true }),
  }
}

/** The pause's end while it's still ahead (ISO); an old one means nothing (D199). */
function activePause(branch: Pick<BranchRow, 'pausedUntil'>, now: Date): string | null {
  return branch.pausedUntil && branch.pausedUntil > now ? toIso(branch.pausedUntil) : null
}

/**
 * The one rule for the customers' default branch (D315): of the branches that take online orders (D328),
 * the first by name that has opening hours, else the first by name. `options` are by name.
 */
function defaultOf<T extends { id: string, hasHours: boolean }>(options: T[], locked: ReadonlySet<string>): T | undefined {
  const open = options.filter(option => !locked.has(option.id))
  return open.find(option => option.hasHours) ?? open[0]
}

export interface ShopBranch {
  branch: PublicBranch
  /** The plan that decided whether the branch takes orders; absent when no plan could lock it. An order's batch requires its version. */
  plan?: CafePlan
}

/**
 * The branch a menu or an order is for: the one named, or the customers' default. Unknown and archived
 * ones are 404, and so is a cafe without a branch. A locked one still answers, with `onlineOrdersOff`.
 */
export async function getShopBranch(db: Db, tenantId: string, id: string | undefined, now = new Date()): Promise<ShopBranch> {
  let branch: BranchRow | undefined
  let locks: CafeLocks | undefined
  if (id === undefined) {
    const { options, added } = await repo.defaultBranchRows(db, tenantId)
    locks = await locksOf(db, tenantId, { branches: added }, now)
    branch = defaultOf(options, locks.branches)
  }
  else {
    const found = await repo.findAddedBranch(db, tenantId, id)
    if (found?.status === 'active') {
      branch = found
      locks = await locksOf(db, tenantId, { branches: found.addedUpTo }, now)
    }
  }
  if (!branch || !locks) throw notFound('This branch')
  return {
    branch: toPublicBranch(branch, await repo.hoursOf(db, tenantId, branch.id), now, locks.branches.has(branch.id)),
    plan: locks.plan,
  }
}

/** An active branch for customers (the menu's header, D93); unknown and archived ones are 404. */
export async function getPublicBranch(db: Db, tenantId: string, id: string, now = new Date()): Promise<PublicBranch> {
  return (await getShopBranch(db, tenantId, id, now)).branch
}

/** The labels of a branch's active tables (no QR links: for counts and sample data, D94). */
export async function activeTableLabels(db: Db, tenantId: string, branchId: string): Promise<string[]> {
  await loadBranch(db, tenantId, branchId)
  return (await repo.listTables(db, tenantId, branchId, 'active')).map(table => table.label)
}

/** Every active branch for customers, by name (launch has one, D45). */
export async function listPublicBranches(db: Db, tenantId: string, now = new Date(), exploreEnabled = true): Promise<PublicBranchListEntry[]> {
  const { options, hours, added } = await repo.publicBranchRows(db, tenantId)
  const { branches: locked } = await locksOf(db, tenantId, { branches: added }, now)
  const hoursByBranch = Map.groupBy(hours, window => window.branchId)
  const defaultId = defaultOf(options.map(({ id }) => ({ id, hasHours: hoursByBranch.has(id) })), locked)?.id
  return options.map(branch => ({
    ...toPublicBranch(branch, hoursByBranch.get(branch.id) ?? [], now, locked.has(branch.id)),
    latitude: branch.latitude,
    longitude: branch.longitude,
    hasExplore: exploreEnabled && branch.hasExplore,
    isDefault: branch.id === defaultId,
  }))
}

// --- Pausing online orders (D199) ---

const minuteStart = (now: Date) => Math.floor(now.getTime() / 60_000) * 60_000

const PAUSE_MINUTES: Record<Exclude<PauseChoice, 'closing'>, number> = { '15m': 15, '30m': 30, '1h': 60 }

/** Who paused the branch's online orders, why and until when; all `null` when it isn't paused. */
export async function getBranchPause(db: Db, tenantId: string, branchId: string, now = new Date()): Promise<BranchPause> {
  const pause = await repo.findPause(db, tenantId, branchId)
  if (!pause) throw branchNotFound()
  const pausedUntil = activePause(pause, now)
  return { branchId, pausedUntil, reason: pausedUntil ? pause.reason : null, pausedByName: pausedUntil ? pause.pausedByName : null }
}

/**
 * Pauses the open branch's online orders for a while (orders already placed carry on). The end is
 * the server's: the choice from now, never past today's closing, so a pause can't outlast the day.
 * Pausing again replaces it. A closed branch is refused. Audited; the branch's `version` stays.
 */
export async function pauseBranch(db: Db, actor: Actor, branchId: string, input: PauseBranchInput, now = new Date()): Promise<BranchPause> {
  const { tenantId } = actor
  const branch = await loadActiveBranch(db, tenantId, branchId)
  const closesIn = minutesUntilClosed(await repo.hoursOf(db, tenantId, branchId), localTime(now, branch.timezone))
  if (closesIn === null) throw branchClosedNow(branch.name)
  if (input.for === 'closing' && closesIn === MINUTES_PER_WEEK) throw branchNoClosingTime(branch.name)
  const minutes = input.for === 'closing' ? closesIn : Math.min(PAUSE_MINUTES[input.for], closesIn)
  const until = new Date((minutes === closesIn ? minuteStart(now) : now.getTime()) + minutes * 60_000)
  await runPauseBatch(db, [
    repo.setPauseStatement(db, tenantId, branchId, { until, by: actor.userId, reason: input.reason }),
    requireOneChange(db),
    audit(db, actor, 'pause', 'branch', branchId, { for: input.for, until: toIso(until), reason: input.reason }),
  ])
  return getBranchPause(db, tenantId, branchId, now)
}

/** Takes online orders again at once. Not paused: nothing to change, nothing audited. */
export async function resumeBranch(db: Db, actor: Actor, branchId: string, now = new Date(), expectedUntil?: string): Promise<BranchPause> {
  const { tenantId } = actor
  await loadActiveBranch(db, tenantId, branchId)
  const current = await getBranchPause(db, tenantId, branchId, now)
  if (!current.pausedUntil) return current
  if (expectedUntil !== undefined && current.pausedUntil !== expectedUntil) throw branchChanged()
  await runPauseBatch(db, [
    repo.resumePauseStatement(db, tenantId, branchId, new Date(current.pausedUntil)),
    requireOneChange(db),
    audit(db, actor, 'resume', 'branch', branchId, { until: current.pausedUntil }),
  ], branchChanged)
  return getBranchPause(db, tenantId, branchId, now)
}

/** A pause write; the branch archived meanwhile fails the guard. */
async function runPauseBatch(db: Db, statements: Statement[], stale = branchArchived) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isStaleWrite(error)) throw stale()
    throw error
  }
}

// --- Settings and hours ---

/** An audit row in the branches feature's own namespace (`branch.<action>`). */
export const audit = (db: Db, actor: Actor, action: string, targetType: string, targetId: string, metadata: Record<string, unknown>) =>
  auditStatement(db, actor, { action: `branch.${action}`, targetType, targetId, metadata })

/** The cafe's branch, archived or not; another cafe's or an unknown one is 404. */
export async function loadBranch(db: Db, tenantId: string, id: string): Promise<BranchRow> {
  const branch = await repo.findBranch(db, tenantId, id)
  if (!branch) throw branchNotFound()
  return branch
}

/** The branch's settings, and whether it's open at `now` (its hours, in its timezone). */
export async function getBranchSettings(db: Db, tenantId: string, id: string, now = new Date()): Promise<BranchSettings> {
  const branch = await loadBranch(db, tenantId, id)
  const [hours, pause, timezoneLocked] = await Promise.all([repo.hoursOf(db, tenantId, id), getBranchPause(db, tenantId, id, now), repo.branchHasOrders(db, tenantId, id)])
  const at = localTime(now, branch.timezone)
  return {
    id: branch.id,
    name: branch.name,
    timezone: branch.timezone,
    timezoneLocked,
    address: branch.address ?? null,
    phone: branch.phone ?? null,
    latitude: branch.latitude,
    longitude: branch.longitude,
    status: branch.status === 'archived' ? 'archived' : 'active',
    hours,
    openNow: hours.some(window => isInWindow(window, at)),
    today: at.weekday,
    pause,
    version: branch.version ?? 1,
  }
}

/**
 * Makes a branch or a table once per key, and answers its id. A try refused because the same request
 * committed while this one was checked (its own name then reads as taken, its place as the last one)
 * finds what that one made.
 */
async function createdOnce(db: Db, scope: IdempotencyScope, request: unknown, work: () => Promise<IdempotentWork<{ id: string }>>): Promise<string> {
  try {
    return (await withIdempotency(db, scope, request, work)).response.id
  }
  catch (error) {
    return (await withIdempotency(db, scope, request, work, { replayOnly: () => error as Error })).response.id
  }
}

/**
 * Adds a branch to the actor's cafe, never open until its hours are set (header `Idempotency-Key`: a
 * retry after a lost answer gets the branch already made, as it is now). The plan's limit is a guard
 * in the insert's batch (two owners adding the last branch at once: one gets `PLAN_REQUIRED`, or
 * `branchLimit` at the most any cafe can have), with the version of the plan it was read from: a plan
 * changed meanwhile is read once more, then 409. A name used by another active branch, ignoring case,
 * is `branchNameTaken` (the database's unique index).
 */
export async function createBranch(db: Db, actor: Actor, input: CreateBranchInput, key: string): Promise<BranchSettings> {
  const { tenantId } = actor
  if (!isKnownTimeZone(input.timezone)) throw unknownTimezone(input.timezone)
  let plan: CafePlan | undefined
  async function work() {
    const id = newId()
    plan = await planOf(db, tenantId)
    return {
      statements: [
        repo.insertBranchStatement(db, { id, tenantId, name: input.name, timezone: input.timezone, now: new Date() }),
        repo.activeBranchesAtMost(db, tenantId, Math.min(plan.limits.branches, MAX_BRANCHES)),
        requirePlanVersion(db, tenantId, plan.version),
        audit(db, actor, 'create', 'branch', id, { name: input.name, timezone: input.timezone }),
      ],
      response: { id },
    }
  }
  const create = () => createdOnce(db, { tenantId, actorId: actor.userId, operation: 'branches.branch.create', key }, input, work)
  const planChangedMeanwhile = async (error: unknown) => isStaleWrite(error) && plan !== undefined && await planMoved(db, tenantId, plan)
  try {
    const id = await create().catch(async (error: unknown) => {
      if (await planChangedMeanwhile(error)) return create()
      throw error
    })
    return await getBranchSettings(db, tenantId, id)
  }
  catch (error) {
    if (isUniqueViolation(error)) throw branchNameTaken(input.name)
    if (!isStaleWrite(error) || !plan) throw error
    if (await planChangedMeanwhile(error)) throw planChanged()
    // No plan allows more than the technical maximum: a larger one wouldn't help there.
    if (await repo.countActiveBranches(db, tenantId) >= MAX_BRANCHES) throw branchLimit()
    throw planRequired({ limit: 'branches', max: plan.limits.branches })
  }
}

/**
 * Saves the fields sent, from the version read: details and hours together, audited. The time zone is
 * locked once the branch has an order (D315): orders keep the business date they were placed on, and
 * reports date sales by the branch's zone. An order placed during this save is caught in the batch;
 * one priced before a zone change is refused by its own checkout guard (the branch's version).
 */
export async function updateBranchSettings(db: Db, actor: Actor, id: string, input: UpdateBranchSettingsInput): Promise<BranchSettings> {
  const { tenantId } = actor
  const branch = await loadBranch(db, tenantId, id)
  if (branch.status === 'archived') throw branchArchived()
  if ((branch.version ?? 1) !== input.version) throw branchChanged()
  if (input.timezone !== undefined && !isKnownTimeZone(input.timezone)) throw unknownTimezone(input.timezone)
  const movesZone = input.timezone !== undefined && input.timezone !== branch.timezone
  if (movesZone && await repo.branchHasOrders(db, tenantId, id)) throw timezoneLocked()
  let hours
  if (input.hours) {
    const problem = windowsProblem(input.hours, 'hours')
    if (problem) throw branchHoursProblem(problem)
    hours = sortWindows(input.hours)
  }

  const changes = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.timezone !== undefined && { timezone: input.timezone }),
    ...(input.address !== undefined && { address: input.address }),
    ...(input.phone !== undefined && { phone: input.phone }),
    ...(input.latitude !== undefined && { latitude: input.latitude, longitude: input.longitude }),
  }
  const changed = Object.fromEntries(Object.entries(changes)
    .filter(([key, value]) => value !== branch[key as keyof BranchRow])
    .map(([key, value]) => [key, { from: branch[key as keyof BranchRow] ?? null, to: value }]))
  const before = hours && await repo.hoursOf(db, actor.tenantId, id)

  try {
    await db.batch([
      repo.touchBranchStatement(db, tenantId, id, input.version, changes),
      requireOneChange(db),
      ...(movesZone ? [repo.requireNoBranchOrders(db, tenantId, id)] : []),
      ...(hours ? repo.replaceHoursStatements(db, tenantId, id, hours) : []),
      audit(db, actor, 'update', 'branch', id, { ...changed, ...(hours && { hours: { from: before, to: hours } }) }),
    ] as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isUniqueViolation(error)) throw branchNameTaken(input.name ?? branch.name)
    if (isStaleWrite(error)) throw movesZone && await repo.branchHasOrders(db, tenantId, id) ? timezoneLocked() : branchChanged()
    throw error
  }
  return getBranchSettings(db, tenantId, id)
}

// --- Dining tables ---

/** "Table 2" before "Table 10": labels compared as people read them. */
const byLabel = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

async function toTable(row: TableRow, qr: QrConfig): Promise<DiningTable> {
  return {
    id: row.id,
    branchId: row.branchId,
    label: row.label,
    area: row.area,
    seats: row.seats,
    status: row.status,
    qrUrl: row.status === 'active' ? tableQrUrl(qr, await tableToken(qr.secret, row.id, row.qrVersion)) : null,
    qrRotatedAt: toIso(row.qrRotatedAt),
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    deleteBlocker: row.deleteBlocker,
  }
}

/** The branch, refused while archived: what every write to a branch starts with. */
export async function loadActiveBranch(db: Db, tenantId: string, branchId: string): Promise<BranchRow> {
  const branch = await loadBranch(db, tenantId, branchId)
  if (branch.status === 'archived') throw branchArchived()
  return branch
}

async function loadTable(db: Db, tenantId: string, branchId: string, tableId: string, qr: QrConfig): Promise<DiningTable> {
  const row = await repo.findTable(db, tenantId, branchId, tableId)
  if (!row) throw tableNotFound()
  return toTable(row, qr)
}

/** The table, checked: in this branch of the tenant, at the version read, and active (unless restoring). */
async function openTable(db: Db, tenantId: string, branchId: string, tableId: string, version: number, allowArchived = false): Promise<TableRow> {
  await loadBranch(db, tenantId, branchId)
  const row = await repo.findTable(db, tenantId, branchId, tableId)
  if (!row) throw tableNotFound()
  if (row.version !== version) throw tableChanged()
  if (!allowArchived && row.status !== 'active') throw tableArchived()
  return row
}

/** Runs a write on one table: a label clash is `tableLabelTaken`, a failed guard `tableChanged`. */
async function runTableBatch(db: Db, statements: Statement[], label: string) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isUniqueViolation(error)) throw tableLabelTaken(label)
    if (isStaleWrite(error)) throw tableChanged()
    throw error
  }
}

export async function listTables(db: Db, tenantId: string, branchId: string, query: TableListQuery, qr: QrConfig): Promise<DiningTable[]> {
  await loadBranch(db, tenantId, branchId)
  const rows = await repo.listTables(db, tenantId, branchId, query.status)
  rows.sort((a, b) => byLabel.compare(a.label, b.label))
  return Promise.all(rows.map(row => toTable(row, qr)))
}

/**
 * Checks a new table and plans its write, with its first QR. At most `MAX_BRANCH_TABLES` per branch (a
 * soft cap, checked before the write: two simultaneous adds at the limit can both pass).
 */
async function planNewTable(db: Db, actor: Actor, branchId: string, input: CreateTableInput, qr: QrConfig): Promise<{ id: string, statements: Statement[] }> {
  await loadActiveBranch(db, actor.tenantId, branchId)
  if (await repo.countTables(db, actor.tenantId, branchId) >= MAX_BRANCH_TABLES) throw tableLimit()
  const id = newId()
  const hash = await tokenHash(await tableToken(qr.secret, id, 1))
  return {
    id,
    statements: [
      repo.insertTableStatement(db, { id, tenantId: actor.tenantId, branchId, label: input.label, area: input.area, seats: input.seats, qrTokenHash: hash, now: new Date() }),
      audit(db, actor, 'table.create', 'dining_table', id, { branchId, label: input.label, area: input.area, seats: input.seats }),
    ],
  }
}

/** Adds a table. Every call makes one: a request goes through `createTableOnce`. */
export async function createTable(db: Db, actor: Actor, branchId: string, input: CreateTableInput, qr: QrConfig): Promise<DiningTable> {
  const { id, statements } = await planNewTable(db, actor, branchId, input, qr)
  await runTableBatch(db, statements, input.label)
  return loadTable(db, actor.tenantId, branchId, id, qr)
}

/**
 * A new table from a request (header `Idempotency-Key`): a retry after a lost answer gets the table
 * already made, as it is now, never a second one. 404 when it was deleted since.
 */
export async function createTableOnce(db: Db, actor: Actor, branchId: string, input: CreateTableInput, key: string, qr: QrConfig): Promise<DiningTable> {
  const scope = { tenantId: actor.tenantId, actorId: actor.userId, operation: 'branches.table.create', key }
  async function work() {
    const { id, statements } = await planNewTable(db, actor, branchId, input, qr)
    return { statements, response: { id } }
  }
  try {
    const id = await createdOnce(db, scope, { branchId, ...input }, work)
    return await loadTable(db, actor.tenantId, branchId, id, qr)
  }
  catch (error) {
    if (isUniqueViolation(error)) throw tableLabelTaken(input.label)
    throw error
  }
}

/** Renames the table or changes its area or seats; its QR stays the same. */
export async function updateTable(db: Db, actor: Actor, branchId: string, tableId: string, input: UpdateTableInput, qr: QrConfig): Promise<DiningTable> {
  const current = await openTable(db, actor.tenantId, branchId, tableId, input.version)
  const changes = {
    ...(input.label !== undefined && { label: input.label }),
    ...(input.area !== undefined && { area: input.area }),
    ...(input.seats !== undefined && { seats: input.seats }),
  }
  await runTableBatch(db, [
    repo.touchTableStatement(db, actor.tenantId, tableId, input.version, changes, new Date()),
    requireOneChange(db),
    audit(db, actor, 'table.update', 'dining_table', tableId, {
      ...(input.label !== undefined && input.label !== current.label && { label: { from: current.label, to: input.label } }),
      ...(input.area !== undefined && input.area !== current.area && { area: { from: current.area, to: input.area } }),
      ...(input.seats !== undefined && input.seats !== current.seats && { seats: { from: current.seats, to: input.seats } }),
    }),
  ], input.label ?? current.label)
  return loadTable(db, actor.tenantId, branchId, tableId, qr)
}

/**
 * Archives the table: its QR stops working until it's restored, and it leaves the shop layout
 * (D273) in the same batch. Restoring doesn't put it back: it waits in the editor's Unplaced list.
 */
export async function archiveTable(db: Db, actor: Actor, branchId: string, tableId: string, input: TableVersionInput, qr: QrConfig): Promise<DiningTable> {
  const current = await openTable(db, actor.tenantId, branchId, tableId, input.version)
  await runTableBatch(db, [
    repo.touchTableStatement(db, actor.tenantId, tableId, input.version, { status: 'archived' }, new Date()),
    requireOneChange(db),
    layoutRepo.deletePlacementStatement(db, actor.tenantId, branchId, tableId),
    audit(db, actor, 'table.archive', 'dining_table', tableId, {}),
  ], current.label)
  return loadTable(db, actor.tenantId, branchId, tableId, qr)
}

/** Restores the table with the same QR, unless an active table took its label meanwhile. */
export async function restoreTable(db: Db, actor: Actor, branchId: string, tableId: string, input: TableVersionInput, qr: QrConfig): Promise<DiningTable> {
  await loadActiveBranch(db, actor.tenantId, branchId)
  const current = await openTable(db, actor.tenantId, branchId, tableId, input.version, true)
  if (current.status !== 'archived') throw tableNotArchived()
  await runTableBatch(db, [
    repo.touchTableStatement(db, actor.tenantId, tableId, input.version, { status: 'active' }, new Date(), true),
    requireOneChange(db),
    audit(db, actor, 'table.restore', 'dining_table', tableId, {}),
  ], current.label)
  return loadTable(db, actor.tenantId, branchId, tableId, qr)
}

/**
 * Deletes an archived table for good (D200), only while no order (any status) was placed at it:
 * checked first for the refusal and again in the batch. Owners only (the admin route); the audit
 * row keeps its label.
 */
export async function deleteTable(db: Db, actor: Actor, branchId: string, tableId: string, input: TableVersionInput): Promise<void> {
  const current = await openTable(db, actor.tenantId, branchId, tableId, input.version, true)
  if (current.status !== 'archived') throw tableNotArchived('Archive this table before deleting it.')
  if (current.deleteBlocker) throw tableHasOrders()
  try {
    await db.batch([
      repo.deleteTableStatement(db, actor.tenantId, branchId, tableId, input.version),
      requireOneChange(db),
      audit(db, actor, 'table.delete', 'dining_table', tableId, { branchId, label: current.label }),
    ])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    const now = await repo.findTable(db, actor.tenantId, branchId, tableId)
    if (!now) throw tableNotFound()
    throw now.version === input.version && now.deleteBlocker ? tableHasOrders() : tableChanged()
  }
}

/** Gives the table a new QR: the printed one stops working at once. */
export async function rotateTableQr(db: Db, actor: Actor, branchId: string, tableId: string, input: TableVersionInput, qr: QrConfig): Promise<DiningTable> {
  const current = await openTable(db, actor.tenantId, branchId, tableId, input.version)
  const qrVersion = current.qrVersion + 1
  const now = new Date()
  await runTableBatch(db, [
    repo.touchTableStatement(db, actor.tenantId, tableId, input.version, { qrVersion, qrTokenHash: await tokenHash(await tableToken(qr.secret, tableId, qrVersion)), qrRotatedAt: now }, now),
    requireOneChange(db),
    // Never the token itself (security.md → Logging).
    audit(db, actor, 'table.rotate_qr', 'dining_table', tableId, { qrVersion }),
  ], current.label)
  return loadTable(db, actor.tenantId, branchId, tableId, qr)
}

/** The branch's active tables for choosing one on a counter order (D340), by label. Never their QR. */
export async function listOrderTables(db: Db, tenantId: string, branchId: string): Promise<OrderTable[]> {
  const rows = await repo.listTables(db, tenantId, branchId, 'active')
  return rows.map(({ id, label, area }) => ({ id, label, area })).sort((a, b) => byLabel.compare(a.label, b.label))
}

/** An active table of this branch and cafe; any other is `null`. */
export async function findActiveTable(db: Db, tenantId: string, branchId: string, tableId: string): Promise<{ id: string, label: string } | null> {
  const row = await repo.findTable(db, tenantId, branchId, tableId)
  return row?.status === 'active' ? { id: row.id, label: row.label } : null
}

/**
 * The table a scanned QR names, in this tenant. Unknown tokens, another tenant's, archived tables and
 * archived branches are all the same 404, so a QR says nothing about why it doesn't work.
 */
export async function resolveTableToken(db: Db, tenantId: string, token: string): Promise<PublicTable> {
  const row = isTokenShaped(token) ? await repo.findTableByTokenHash(db, await tokenHash(token)) : undefined
  if (!row || row.tenantId !== tenantId || row.tableStatus !== 'active' || row.branchStatus !== 'active') throw tableNotFound()
  return { branch: { id: row.branchId, name: row.branchName }, table: { id: row.tableId, label: row.label } }
}

/**
 * A scanned QR code anywhere (`GET /api/tables/{token}`, D140): the table, its branch and its cafe,
 * so the page can open that cafe's menu. Unknown tokens, archived tables or branches and paused
 * cafes are all 404.
 */
export async function scanTableToken(db: Db, token: string): Promise<ScannedTable> {
  const row = isTokenShaped(token) ? await repo.findTableByTokenHash(db, await tokenHash(token)) : undefined
  if (!row || row.tableStatus !== 'active' || row.branchStatus !== 'active' || (row.tenantStatus ?? 'active') !== 'active') throw tableNotFound()
  return { cafe: { slug: row.tenantSlug, name: row.tenantName }, branch: { id: row.branchId, name: row.branchName }, table: { id: row.tableId, label: row.label } }
}

/**
 * Today's date (`YYYY-MM-DD`) for the cafe as a whole: in its first active branch's time zone
 * (each branch's own day where it matters, like a promotion's prices). `fallback` without a branch.
 */
export async function cafeToday(db: Db, tenantId: string, now = new Date(), fallback = 'Asia/Phnom_Penh'): Promise<string> {
  const first = (await repo.listActiveBranches(db, tenantId))[0]
  const branch = first && await repo.findBranch(db, tenantId, first.id)
  return localDate(now, branch?.timezone ?? fallback)
}

/** Capture before resolving the branch/table for checkout; put the guard in its write batch. */
export function captureCheckoutBranchGuard(db: Db, tenantId: string, branchId: string): Promise<{ guard: Statement }> {
  return captureSnapshotGuard(db, repo.checkoutSnapshot(db, tenantId, branchId))
}
