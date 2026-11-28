import * as v from 'valibot'
import type { WeeklyWindow } from './common'
import { MAX_WEEKLY_WINDOWS, nameSchema, textSchema, versionSchema, weeklyWindowSchema } from './common'
import { phoneSchema } from './phone'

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
/** Active branches per cafe (D197; later the cafe's subscription sets it). */
export const MAX_BRANCHES = 10
/** Tables per branch, archived ones included. */
export const MAX_BRANCH_TABLES = 200

/** `GET /api/c/<slug>/admin/branches/counts`: the cafe's active branches, and how many have opening hours (the Overview's setup step, D155). */
export interface BranchCounts {
  active: number
  withHours: number
}

export interface BranchSettings {
  id: string
  name: string
  /** IANA zone of the branch's wall clock ("Asia/Phnom_Penh"): its hours and the menu's rules use it. */
  timezone: string
  address: string | null
  /** E.164 (`+85512345678`, D127); a branch saved before D127 may hold free text until its next save. */
  phone: string | null
  latitude: number | null
  longitude: number | null
  status: 'active' | 'archived'
  /** By weekday, then start time. None: never open. */
  hours: WeeklyWindow[]
  /** Open at the moment of the request, by its hours in its timezone. */
  openNow: boolean
  /** Today's ISO weekday (1 = Monday) in the branch's timezone, for "today's hours". */
  today: number
  /** Online orders paused from the counter (D199); `null` fields when not paused. */
  pause: BranchPause
  version: number
}

const timezoneSchema = v.pipe(v.string(), v.trim(), v.minLength(1, 'Required'), v.maxLength(64, 'Not a time zone'))

/** A new branch: its name and clock; the rest (address, phone, hours, tables) is set on its page. */
export const createBranchSchema = v.strictObject({
  name: nameSchema(BRANCH_NAME_MAX),
  timezone: timezoneSchema,
})
export type CreateBranchInput = v.InferOutput<typeof createBranchSchema>

const optionalText = (max: number) => v.nullable(v.pipe(textSchema(max), v.transform(text => text || null)))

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
  address: v.optional(optionalText(BRANCH_ADDRESS_MAX)),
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

export interface DiningTable {
  id: string
  branchId: string
  label: string
  /** Where it is ("Main floor", "Patio"); `null`: not set. */
  area: string | null
  seats: number
  status: DiningTableStatus
  /** The link printed as its QR code; `null` while archived (the QR doesn't work then). */
  qrUrl: string | null
  qrRotatedAt: string
  version: number
  createdAt: string
  updatedAt: string
  /** `ordered` while an order (any status) was placed at it, so it stays archived; else `null` (D200). */
  deleteBlocker: TableDeleteBlocker | null
}

export const TABLE_DELETE_BLOCKERS = ['ordered'] as const
export type TableDeleteBlocker = typeof TABLE_DELETE_BLOCKERS[number]

export const tableListQuerySchema = v.object({
  status: v.optional(v.picklist(['active', 'archived', 'all']), 'active'),
})
export type TableListQuery = v.InferOutput<typeof tableListQuerySchema>

const tableLabel = nameSchema(TABLE_LABEL_MAX)
const tableArea = optionalText(TABLE_AREA_MAX)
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
export interface PublicTable {
  branch: { id: string, name: string }
  table: { id: string, label: string }
}

/**
 * `GET /api/tables/{token}`: the table a scanned QR code names, and its cafe (D140). Global: a
 * printed code carries no cafe address, so the token finds the cafe.
 */
export interface ScannedTable extends PublicTable {
  cafe: { slug: string, name: string }
}

/** When a closed branch opens next, on its own clock. */
export interface NextOpening {
  /** 0: later today, 1: tomorrow, up to 7 (the same weekday next week). */
  inDays: number
  /** ISO: 1 = Monday … 7 = Sunday. */
  weekday: number
  /** Minutes after midnight. */
  startMinute: number
}

/**
 * A branch as customers see it (`GET /api/public/branches`, and the menu's `branch`, D93): its
 * details and whether it takes orders now. Orders are accepted only while it's open (D45).
 */
export interface PublicBranch {
  id: string
  name: string
  address: string | null
  phone: string | null
  timezone: string
  openNow: boolean
  /**
   * While open: minutes until it closes (through back-to-back windows); `null` while closed. Online
   * orders stop `LAST_ORDERS_MINUTES` before (D99).
   */
  closesInMinutes: number | null
  /** While closed: when it opens next; `null` while open, or with no opening hours at all. */
  nextOpening: NextOpening | null
  /**
   * While open: online orders paused until then (ISO; D199), `null` when not paused. Who paused and
   * why are staff-only (`BranchPause`).
   */
  pausedUntil: string | null
}

/** The public branch list also describes Explore availability. */
export interface PublicBranchListEntry extends PublicBranch {
  latitude: number | null
  longitude: number | null
  hasExplore: boolean
}

// --- Pausing online orders (D199) ---

/** How long a pause lasts: 15 or 30 minutes, an hour, or until closing; never past closing. */
export const PAUSE_CHOICES = ['15m', '30m', '1h', 'closing'] as const
export type PauseChoice = typeof PAUSE_CHOICES[number]
export const PAUSE_REASON_MAX = 140

export const pauseBranchSchema = v.strictObject({
  for: v.picklist(PAUSE_CHOICES, 'Choose how long'),
  reason: v.optional(v.nullable(v.pipe(textSchema(PAUSE_REASON_MAX), v.transform(text => text || null))), null),
})
export type PauseBranchInput = v.InferOutput<typeof pauseBranchSchema>

/** A branch's pause as staff see it: `null` fields when it isn't paused. */
export interface BranchPause {
  branchId: string
  pausedUntil: string | null
  reason: string | null
  /** `null` when not paused, or when the account is gone. */
  pausedByName: string | null
}
