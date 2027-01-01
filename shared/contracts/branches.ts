import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, counterPath, deleteAtVersion, idempotent, MAX_WEEKLY_WINDOWS, nameSchema, optionalTextSchema, pathIdParam, textSchema, timestampSchema, versionSchema, weeklyWindowOutputSchema, weeklyWindowSchema, withPath, withPathPipe } from './common'
import { PAUSE_REASON_MAX } from './order-values'
import { phoneSchema } from './phone'
import { MAX_BRANCHES } from './plan-values'
import { publicExploreLayoutOutput } from './shop-layout'

export { MAX_BRANCH_TABLES } from './common'
export { MAX_BRANCHES } from './plan-values'

/**
 * Branches, their settings and dining tables (`/api/admin/branches/{branchId}`, step 5.1, D91).
 * Owners add branches (D197), at most `MAX_BRANCHES` per cafe; a branch is never archived here
 * yet. A new cafe's first branch comes with it (D142). Its hours are weekly
 * windows in its own timezone, like availability rules; a branch with none is never open. Each
 * active table has a QR URL the admin can show at any time; rotating it makes the printed one stop
 * working. docs/plans/branch-settings.md
 */

export const BRANCH_NAME_MAX = 60
export const BRANCH_ADDRESS_MAX = 200
export const TABLE_LABEL_MAX = 20
export const TABLE_AREA_MAX = 40
/** People at a table (D273): the shop designer draws as many chairs. */
export const TABLE_SEATS_MIN = 1
export const TABLE_SEATS_MAX = 20
export const TABLE_SEATS_DEFAULT = 2
/** Tables per branch, archived ones included. */

/** `GET /api/c/<slug>/admin/branches/counts`: the cafe's active branches, how many have opening hours, and their active tables (the Overview's setup steps, D155). */
export type BranchCounts = v.InferOutput<typeof branchCountsSchema>

/** A branch's settings and weekly hours, and whether it's open now (D91). */
export type BranchSettings = v.InferOutput<typeof branchSettingsSchema>

const timezoneSchema = v.pipe(v.string(), v.trim(), v.minLength(1, 'Required'), v.maxLength(64, 'Not a time zone'))

/** A new branch: its name and clock; the rest (address, phone, hours, tables) is set on its page. */
export const createBranchSchema = v.strictObject({
  name: nameSchema(BRANCH_NAME_MAX),
  timezone: timezoneSchema,
})
export type CreateBranchInput = v.InferOutput<typeof createBranchSchema>

export function branchPinIsPaired(latitude: number | null | undefined, longitude: number | null | undefined): boolean {
  return (latitude === undefined) === (longitude === undefined)
    && (latitude === null) === (longitude === null)
}

export const latitudeSchema = v.pipe(v.number(), v.finite(), v.minValue(-90), v.maxValue(90))
export const longitudeSchema = v.pipe(v.number(), v.finite(), v.minValue(-180), v.maxValue(180))

/** Only the fields to change: absent keeps, `null` (or blank) clears address and phone. `hours` replaces the week. */
export const updateBranchSettingsSchema = v.pipe(v.strictObject({
  version: versionSchema,
  name: v.optional(nameSchema(BRANCH_NAME_MAX)),
  timezone: v.optional(timezoneSchema),
  address: v.optional(optionalTextSchema(BRANCH_ADDRESS_MAX)),
  phone: v.optional(phoneSchema),
  latitude: v.optional(v.nullable(latitudeSchema)),
  longitude: v.optional(v.nullable(longitudeSchema)),
  hours: v.optional(v.pipe(
    v.array(weeklyWindowSchema),
    v.maxLength(MAX_WEEKLY_WINDOWS, `At most ${MAX_WEEKLY_WINDOWS} opening windows`),
  )),
}), v.forward(
  v.partialCheck([['latitude'], ['longitude']], ({ latitude, longitude }) => branchPinIsPaired(latitude, longitude), 'Provide both coordinates, or clear both.'),
  ['latitude'],
))
export type UpdateBranchSettingsInput = v.InferOutput<typeof updateBranchSettingsSchema>

// --- Dining tables ---

export const DINING_TABLE_STATUSES = ['active', 'archived'] as const
export type DiningTableStatus = typeof DINING_TABLE_STATUSES[number]

export type DiningTable = v.InferOutput<typeof diningTableSchema>

export const TABLE_DELETE_BLOCKERS = ['ordered'] as const
export type TableDeleteBlocker = typeof TABLE_DELETE_BLOCKERS[number]

export const tableListQuerySchema = v.object({
  status: v.optional(v.picklist(['active', 'archived', 'all']), 'active'),
})
export type TableListQuery = v.InferOutput<typeof tableListQuerySchema>

const tableLabel = nameSchema(TABLE_LABEL_MAX)
const tableArea = optionalTextSchema(TABLE_AREA_MAX)
const tableSeats = v.pipe(
  v.number(),
  v.integer('Whole people only'),
  v.minValue(TABLE_SEATS_MIN, `At least ${TABLE_SEATS_MIN}`),
  v.maxValue(TABLE_SEATS_MAX, `At most ${TABLE_SEATS_MAX}`),
)

export const createTableSchema = v.strictObject({
  label: tableLabel,
  area: v.optional(tableArea, null),
  seats: v.optional(tableSeats, TABLE_SEATS_DEFAULT),
})
export type CreateTableInput = v.InferOutput<typeof createTableSchema>

/** Only the fields to change: absent keeps, `null` (or blank) clears the area. */
export const updateTableSchema = v.strictObject({
  version: versionSchema,
  label: v.optional(tableLabel),
  area: v.optional(tableArea),
  seats: v.optional(tableSeats),
})
export type UpdateTableInput = v.InferOutput<typeof updateTableSchema>

/** Archive, restore or rotate the QR: the version read. */
export const tableVersionSchema = v.strictObject({ version: versionSchema })
export type TableVersionInput = v.InferOutput<typeof tableVersionSchema>

/** A cafe's table as checkout resolves its QR token (`/api/c/<slug>/…`). */
export const publicTableSchema = v.object({
  branch: v.object({ id: v.string(), name: v.string() }),
  table: v.object({ id: v.string(), label: v.string() }),
})
export type PublicTable = v.InferOutput<typeof publicTableSchema>

/**
 * `GET /api/tables/{token}`: the table a scanned QR code names, and its cafe (D140). Global: a
 * printed code carries no cafe address, so the token finds the cafe.
 */
export const scannedTableSchema = v.object({
  ...publicTableSchema.entries,
  cafe: v.object({ slug: v.string(), name: v.string() }),
})
export type ScannedTable = v.InferOutput<typeof scannedTableSchema>

/** When a closed branch opens next, on its own clock. */
export const nextOpeningSchema = v.object({
  /** 0: later today, 1: tomorrow, up to 7 (the same weekday next week). */
  inDays: v.number(),
  /** ISO: 1 = Monday … 7 = Sunday. */
  weekday: v.number(),
  /** Minutes after midnight. */
  startMinute: v.number(),
})
export type NextOpening = v.InferOutput<typeof nextOpeningSchema>

/**
 * A branch as customers see it (`GET /api/public/branches`, and the menu's `branch`, D93): its
 * details and whether it takes orders now. Orders are accepted only while it's open (D45).
 */
export const publicBranchSchema = v.object({
  id: v.string(),
  name: v.string(),
  address: v.nullable(v.string()),
  phone: v.nullable(v.string()),
  timezone: v.string(),
  openNow: v.boolean(),
  /**
   * Minutes until closing, including consecutive opening windows. `null` when closed or always
   * open. Online orders stop `LAST_ORDERS_MINUTES` before closing (D99).
   */
  closesInMinutes: v.nullable(v.number()),
  /** True if online orders cannot resume before the current opening ends. */
  pausedThroughCutoff: v.optional(v.boolean()),
  /** The branch takes no online orders at all, whatever its hours; its menu still opens. Absent: it does. */
  onlineOrdersOff: v.optional(v.boolean()),
  nextOpening: v.nullable(nextOpeningSchema),
  /**
   * While open: online orders paused until then (ISO; D199), `null` when not paused. Who paused and
   * why are staff-only (`BranchPause`).
   */
  pausedUntil: v.nullable(v.string()),
})
export type PublicBranch = v.InferOutput<typeof publicBranchSchema>

/** Whether a branch is open now by its hours, as the counter's queue carries it. */
export const branchOpeningSchema = v.pick(publicBranchSchema, ['openNow', 'closesInMinutes', 'nextOpening'])
export type BranchOpening = v.InferOutput<typeof branchOpeningSchema>

/** The public branch list also describes Explore availability. */
export const publicBranchListEntrySchema = v.object({
  ...publicBranchSchema.entries,
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  hasExplore: v.boolean(),
  /** The one shown to a customer who picked none, as the menu without a branch answers (D315). */
  isDefault: v.boolean(),
})
export type PublicBranchListEntry = v.InferOutput<typeof publicBranchListEntrySchema>

// --- Pausing online orders (D199) ---

/** How long a pause lasts: 15 or 30 minutes, an hour, or until closing; never past closing. */
export const PAUSE_CHOICES = ['15m', '30m', '1h', 'closing'] as const
export type PauseChoice = typeof PAUSE_CHOICES[number]

export const pauseBranchSchema = v.strictObject({
  for: v.picklist(PAUSE_CHOICES, 'Choose how long'),
  reason: v.optional(v.nullable(v.pipe(textSchema(PAUSE_REASON_MAX), v.transform(text => text || null))), null),
})
export type PauseBranchInput = v.InferOutput<typeof pauseBranchSchema>

/** A branch's pause as staff see it: `null` fields when it isn't paused. */
export type BranchPause = v.InferOutput<typeof branchPauseSchema>

/** A scanned table QR (`GET /api/tables/{token}`): global, the token finds the cafe (D140). */
export const tablesContract = {
  scan: oc
    .route({ method: 'GET', path: '/tables/{token}', tags: ['Tables'], summary: 'The table a scanned QR code names' })
    .input(v.object({ token: pathIdParam }))
    .output(scannedTableSchema),
}

/** A cafe's branches as anyone sees them (`/api/c/<slug>/public/…`). */
export const publicBranchesContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/public/branches', tags: ['Public'], summary: 'Active branches and whether each takes orders now' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(v.array(publicBranchListEntrySchema)),
  /**
   * The branch's published drawing (Explore). Its output is typed but not yet described or checked:
   * the floor schema is an editor's input validator (D282), too strict for saved older floors.
   */
  explore: oc
    .route({ method: 'GET', path: '/c/{slug}/public/explore/branches/{branchId}', tags: ['Public'], summary: 'A branch\'s published drawing (Explore)' })
    .input(v.object({ slug: cafeSlugParam, branchId: pathIdParam }))
    .output(publicExploreLayoutOutput),
}

/** A table to choose for an order made at the counter (D340): no QR link, which opens the table's menu. */
export const orderTableSchema = v.object({
  id: v.string(),
  label: v.string(),
  area: v.nullable(v.string()),
})
export type OrderTable = v.InferOutput<typeof orderTableSchema>

export const diningTableSchema = v.object({
  id: v.string(),
  branchId: v.string(),
  label: v.string(),
  /** Where it is ("Main floor", "Patio"); `null`: not set. */
  area: v.nullable(v.string()),
  seats: v.number(),
  status: v.picklist(DINING_TABLE_STATUSES),
  /** The link printed as its QR code; `null` while archived (the QR doesn't work then). */
  qrUrl: v.nullable(v.string()),
  qrRotatedAt: v.string(),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
  /** `ordered` while an order (any status) was placed at it, so it stays archived; else `null` (D200). */
  deleteBlocker: v.nullable(v.picklist(TABLE_DELETE_BLOCKERS)),
})

/** A branch's pause of online orders (D199): until when, why and by whom. */
export const branchPauseSchema = v.object({
  branchId: v.string(),
  pausedUntil: v.nullable(v.string()),
  reason: v.nullable(v.string()),
  /** `null` when not paused, or when the account is gone. */
  pausedByName: v.nullable(v.string()),
})

const TABLES = ['Counter: tables']
const tablePath = { ...counterPath, tableId: pathIdParam }

/** A branch's dining tables at the counter (D198: `table:manage`, `table:rotateQr`). */
export const counterTablesContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/tables', tags: TABLES, summary: 'The branch\'s tables' })
    .input(withPath(counterPath, tableListQuerySchema))
    .output(v.array(diningTableSchema)),
  create: idempotent({ method: 'POST', path: '/c/{slug}/counter/{branchId}/tables', tags: TABLES, summary: 'Add a table with its QR' })
    .input(withPath(counterPath, createTableSchema))
    .output(diningTableSchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/counter/{branchId}/tables/{tableId}', tags: TABLES, summary: 'Change a table' })
    .input(withPath(tablePath, updateTableSchema))
    .output(diningTableSchema),
  archive: oc
    .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/tables/{tableId}/archive', tags: TABLES, summary: 'Archive a table (its QR stops working)' })
    .input(withPath(tablePath, tableVersionSchema))
    .output(diningTableSchema),
  restore: oc
    .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/tables/{tableId}/restore', tags: TABLES, summary: 'Restore an archived table' })
    .input(withPath(tablePath, tableVersionSchema))
    .output(diningTableSchema),
  rotateQr: oc
    .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/tables/{tableId}/rotate-qr', tags: TABLES, summary: 'A new QR code (the old one stops working)' })
    .input(withPath(tablePath, tableVersionSchema))
    .output(diningTableSchema),
}

/** Pausing a branch's online orders from the counter (D199). */
export const counterPauseContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/pause', tags: ['Counter: pause'], summary: 'Whether online orders are paused' })
    .input(v.object(counterPath))
    .output(branchPauseSchema),
  pause: oc
    .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/pause', tags: ['Counter: pause'], summary: 'Pause online orders' })
    .input(withPath(counterPath, pauseBranchSchema))
    .output(branchPauseSchema),
  resume: oc
    .route({ method: 'POST', path: '/c/{slug}/counter/{branchId}/resume', tags: ['Counter: pause'], summary: 'Take online orders again' })
    .input(withPath(counterPath, v.strictObject({ expectedUntil: v.pipe(timestampSchema(), v.maxLength(32)) })))
    .output(branchPauseSchema),
}

export const branchCountsSchema = v.object({
  active: v.number(),
  withHours: v.number(),
  /** Active dining tables at those branches (each has a QR code to print). */
  activeTables: v.number(),
})

export const branchSettingsSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** IANA zone of the branch's wall clock ("Asia/Phnom_Penh"): its hours and the menu's rules use it. */
  timezone: v.string(),
  /** The branch has an order, so its time zone can't change any more (D315). */
  timezoneLocked: v.boolean(),
  address: v.nullable(v.string()),
  /** E.164 (`+85512345678`, D127); a branch saved before D127 may hold free text until its next save. */
  phone: v.nullable(v.string()),
  latitude: v.nullable(v.number()),
  longitude: v.nullable(v.number()),
  status: v.picklist(['active', 'archived']),
  /** By weekday, then start time. None: never open. */
  hours: v.array(weeklyWindowOutputSchema),
  /** Open at the moment of the request, by its hours in its timezone. */
  openNow: v.boolean(),
  /** Today's ISO weekday (1 = Monday) in the branch's timezone, for "today's hours". */
  today: v.number(),
  /** Online orders paused from the counter (D199); `null` fields when not paused. */
  pause: branchPauseSchema,
  version: v.number(),
})

/** An active branch for pickers (`BranchOption`). `locked`: over the branch limit of the cafe's plan (D328). */
export const branchOptionSchema = v.object({ id: v.string(), name: v.string(), locked: v.boolean() })
export type BranchOption = v.InferOutput<typeof branchOptionSchema>

const BRANCHES = ['Admin: branches']
const adminBranchPath = { slug: cafeSlugParam, branchId: pathIdParam }
const adminTablePath = { ...adminBranchPath, tableId: pathIdParam }

/** A cafe's branches in its admin (D91, D197): `branch:read` to see, `branch:update` to change. */
export const adminBranchesContract = {
  options: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/branches/options', tags: BRANCHES, summary: 'Active branches for pickers, by name' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(v.array(branchOptionSchema)),
  counts: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/branches/counts', tags: BRANCHES, summary: 'Active branches, how many have opening hours, and their active tables' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(branchCountsSchema),
  create: idempotent({ method: 'POST', path: '/c/{slug}/admin/branches', tags: BRANCHES, summary: 'Add a branch (owners)', description: `At most ${MAX_BRANCHES} active branches (D197). The cafe's plan may allow fewer (403 \`PLAN_REQUIRED\`, D328).`, successStatus: 201 })
    .input(withPath({ slug: cafeSlugParam }, createBranchSchema))
    .output(branchSettingsSchema),
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/branches/{branchId}', tags: BRANCHES, summary: 'A branch\'s settings and hours' })
    .input(v.object(adminBranchPath))
    .output(branchSettingsSchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/admin/branches/{branchId}', tags: BRANCHES, summary: 'Change a branch\'s details or hours', description: 'Only the fields sent change. Changing `hours` also needs `settings:manage`.' })
    .input(withPathPipe(adminBranchPath, updateBranchSettingsSchema))
    .output(branchSettingsSchema),
  resume: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/branches/{branchId}/resume', tags: BRANCHES, summary: 'Take online orders again', description: 'Pausing is the counter\'s (D199).' })
    .input(v.object(adminBranchPath))
    .output(branchPauseSchema),
}

const ADMIN_TABLES = ['Admin: tables']

/** A branch's dining tables in the admin (`branch:update`); deleting one is the admin's only (D200). */
export const adminTablesContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/branches/{branchId}/tables', tags: ADMIN_TABLES, summary: 'The branch\'s tables' })
    .input(withPath(adminBranchPath, tableListQuerySchema))
    .output(v.array(diningTableSchema)),
  create: idempotent({ method: 'POST', path: '/c/{slug}/admin/branches/{branchId}/tables', tags: ADMIN_TABLES, summary: 'Add a table with its QR' })
    .input(withPath(adminBranchPath, createTableSchema))
    .output(diningTableSchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/admin/branches/{branchId}/tables/{tableId}', tags: ADMIN_TABLES, summary: 'Change a table' })
    .input(withPath(adminTablePath, updateTableSchema))
    .output(diningTableSchema),
  archive: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/branches/{branchId}/tables/{tableId}/archive', tags: ADMIN_TABLES, summary: 'Archive a table (its QR stops working)' })
    .input(withPath(adminTablePath, tableVersionSchema))
    .output(diningTableSchema),
  restore: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/branches/{branchId}/tables/{tableId}/restore', tags: ADMIN_TABLES, summary: 'Restore an archived table' })
    .input(withPath(adminTablePath, tableVersionSchema))
    .output(diningTableSchema),
  rotateQr: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/branches/{branchId}/tables/{tableId}/rotate-qr', tags: ADMIN_TABLES, summary: 'A new QR code (the old one stops working)' })
    .input(withPath(adminTablePath, tableVersionSchema))
    .output(diningTableSchema),
  delete: oc
    .route({ method: 'DELETE', path: '/c/{slug}/admin/branches/{branchId}/tables/{tableId}', tags: ADMIN_TABLES, summary: 'Delete an archived table no order was placed at', description: '409 `TABLE_HAS_ORDERS` when one was (D200).', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(adminTablePath))
    .output(v.undefined()),
}
