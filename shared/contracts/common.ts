import type { AnySchema, Route } from '@orpc/contract'
import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { isCalendarDate } from '../utils/calendar-date'
import { trimInvisible } from '../utils/text'
import type { PlanNeed } from './plans'

/**
 * Shared API conventions (docs/server/architecture.md → Conventions):
 * - JSON in and out; ids are opaque strings; timestamps are ISO 8601 UTC strings.
 * - Failures use an HTTP status and the error body below; never HTTP 200 with a failure flag.
 * - Lists that can grow are paginated with `page` (1-based) and `pageSize`.
 */

export const STATUSES = ['ACTIVE', 'INACTIVE'] as const
export type Status = typeof STATUSES[number]

export const MAX_BRANCH_TABLES = 200

const outputDocumentation = new WeakMap<AnySchema, v.GenericSchema>()

/** Describe a stored response while preserving the bytes and types of historical records. */
export function documentedOutput<S extends AnySchema>(output: S, shape: v.GenericSchema): S {
  outputDocumentation.set(output, shape)
  return output
}

export function documentedOutputShape(schema: AnySchema | undefined) {
  return schema && outputDocumentation.get(schema)
}

/**
 * The error body of every failed API request (the `data` of h3's JSON error response;
 * docs/server/architecture.md → Errors). `code` is machine-readable (shared codes in
 * server/utils/errors.ts, feature codes in each feature's `*.errors.ts`); `message` is safe to
 * show to users; `fieldErrors` maps a request field path (`name`, `variations.0.priceMinor`) to
 * its messages; `plan` says what the cafe's plan is missing (`PLAN_REQUIRED` only, D328);
 * `requestId` finds the log line.
 */
export interface ApiErrorBody {
  code: string
  message: string
  fieldErrors?: Record<string, string[]>
  plan?: PlanNeed
  requestId?: string
}

export interface Page<T> {
  items: T[]
  /** 1-based. */
  page: number
  pageSize: number
  total: number
  totalPages: number
}

/** A `Page<T>` response's schema, for a contract's output. */
export const pageSchema = <T extends v.GenericSchema>(item: T) => v.object({
  items: v.array(item),
  page: v.number(),
  pageSize: v.number(),
  total: v.number(),
  totalPages: v.number(),
})

/**
 * A contract input: the path's parameters plus a body or query schema, keeping the schema's
 * strictness (a strict body still refuses unknown keys). Path parameters arrive as strings and
 * override body fields of the same name (docs/plans/api-contract.md).
 */
export function withPath<P extends v.ObjectEntries, S extends v.ObjectSchema<v.ObjectEntries, undefined> | v.StrictObjectSchema<v.ObjectEntries, undefined>>(params: P, schema: S) {
  const entries = { ...schema.entries, ...params } as S['entries'] & P
  return (schema.type === 'strict_object' ? v.strictObject(entries) : v.object(entries)) as S extends v.StrictObjectSchema<v.ObjectEntries, undefined> ? v.StrictObjectSchema<S['entries'] & P, undefined> : v.ObjectSchema<S['entries'] & P, undefined>
}

/**
 * Declares the required key in the typed client and OpenAPI. The server still reads and validates
 * the header after the access check (`idempotencyKey()` in server/orpc/base.ts).
 */
export function idempotent({ spec, ...route }: Route) {
  return oc.$meta({ requiresIdempotencyKey: true as const }).route({
    ...route,
    spec: (operation) => {
      const documented = typeof spec === 'function' ? spec(operation) : spec ?? operation
      return {
        ...documented,
        parameters: [...(documented.parameters ?? []), {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          description: 'A UUID made once per user action and sent again on every retry: a retry answers the first result instead of acting twice.',
          schema: { type: 'string', format: 'uuid' },
        }],
      }
    },
  })
}

/** OpenAPI examples for an invalid header or a key reused with different input. */
export const idempotencyErrors = {
  VALIDATION_FAILED: { status: 400, message: 'The Idempotency-Key header is required and must be a UUID.' },
  IDEMPOTENCY_MISMATCH: { status: 422, message: 'This request reuses the key of a different request. Start the action again.' },
}

/** A path id: the handler reads it with `readIdParam`, so a malformed one is 404, never 400. */
export const pathIdParam = v.pipe(v.string(), v.minLength(1))

/** Output fields: a string or `null` (nullable fields are always present, never missing). */
export const nullableString = v.nullable(v.string())

export const MAX_PAGE_SIZE = 100

export const idSchema = v.pipe(v.string(), v.uuid('Must be a valid id'))
export const statusSchema = v.picklist(STATUSES, 'Must be ACTIVE or INACTIVE')
export const versionSchema = v.pipe(v.number(), v.integer(), v.minValue(1))

/** `label` names the field in its empty message ("Reason is required"); without it, "Required". A name needs a visible character. */
export const nameSchema = (max = 100, label?: string) =>
  v.pipe(v.string(), v.transform(trimInvisible), v.minLength(1, label ? `${label} is required` : 'Required'), v.maxLength(max, `Max ${max} characters`))
export const textSchema = (max = 500) => v.pipe(v.string(), v.trim(), v.maxLength(max, `Max ${max} characters`))
/**
 * Optional free text in a body: blank is no value (`null`). Takes `null` as well as a string,
 * because the body types are the schema's output and clients send a blank field as `null`.
 */
export const optionalTextSchema = (max = 500) => v.nullable(v.pipe(textSchema(max), v.transform(text => text || null)))

const NO_SUCH_DAY = 'Not a date in the calendar'

/** A day (`YYYY-MM-DD`) that exists: `v.isoDate` alone lets 2027-02-31 through. */
export const calendarDateSchema = (message: string) => v.pipe(v.string(), v.isoDate(message), v.check(isCalendarDate, NO_SUCH_DAY))

/**
 * A date and time with its time zone, on a day that exists. The day is checked as written, before
 * its offset: 2026-10-01T02:00+07:00 is still September in UTC. `v.isoTimestamp` also takes an
 * offset of hours only (`+07`) or after a space, which `Date` can't read: refused here, or it fails
 * later as a 500.
 */
export const timestampSchema = (message = 'Must be a date and time') =>
  v.pipe(v.string(), v.isoTimestamp(message), v.check(timestamp => !Number.isNaN(Date.parse(timestamp)), message), v.check(timestamp => isCalendarDate(timestamp.slice(0, 10)), NO_SUCH_DAY))

/**
 * The cafe in a contract path (`/c/{slug}/…`, D140). Only a string here: the server resolves it
 * (`requireTenant`, unknown 404), and the app's client fills it from the page's address.
 */
export const cafeSlugParam = v.pipe(v.string(), v.minLength(1))

/**
 * A branch of the cafe's counter, from the path (`/c/{slug}/counter/{branchId}/…`, D198). The
 * branch is always the path's: path parameters override a query's or body's field of the same name.
 */
export const counterPath = { slug: cafeSlugParam, branchId: v.pipe(v.string(), v.minLength(1)) }

/** A query-string integer (query values arrive as strings). */
export const intParam = (min: number, max: number) => v.pipe(
  // A number too: the app's typed client passes `page: 2`; the query string still sends text.
  v.union([v.string(), v.number()]),
  // OpenAPI describes the parameter before URL serialization. Replace the input union with the
  // integer and range that the actions below enforce after reading the query string.
  v.metadata({ type: 'integer', minimum: min, maximum: max, anyOf: undefined }),
  v.transform(String),
  v.regex(/^\d+$/, 'Must be a whole number'),
  v.transform(Number),
  v.minValue(min),
  v.maxValue(max),
)

/**
 * A delete's version, as `?version=` (D200). Nitro 2 on Cloudflare Workers forwards a body only
 * for POST, PUT and PATCH, so a DELETE's body never reaches the route there (it does on Node).
 */
export const deleteVersionQuerySchema = v.strictObject({ version: intParam(1, Number.MAX_SAFE_INTEGER) })

/** An optional query-string filter: '' counts as absent. */
export const optionalParam = <T extends v.GenericSchema<string, unknown>>(schema: T, metadata: Record<string, unknown> = {}) =>
  v.optional(v.pipe(v.string(), v.metadata(metadata), v.transform(value => value || undefined), v.optional(schema)))

/** List the filter's accepted choices and the blank spelling of an omitted filter in OpenAPI. */
export const optionalEnumParam = <const T extends readonly string[]>(choices: T) =>
  optionalParam(v.picklist(choices), { enum: ['', ...choices], description: 'An empty value is treated as absent.' })

export const pageQuerySchema = {
  page: v.optional(intParam(1, 100_000), 1),
  pageSize: v.optional(intParam(1, MAX_PAGE_SIZE), 20),
}

export function totalPages(total: number, pageSize: number) {
  return Math.max(1, Math.ceil(total / pageSize))
}

/** A page's response (`Page<T>`) from the page's items, the query that asked and how many match. */
export function toPage<T>(items: T[], query: { page: number, pageSize: number }, total: number): Page<T> {
  return { items, page: query.page, pageSize: query.pageSize, total, totalPages: totalPages(total, query.pageSize) }
}

/** One page of a list held in memory (a report computed in full), as a `Page<T>`. */
export function slicePage<T>(rows: readonly T[], query: { page: number, pageSize: number }): Page<T> {
  const start = (query.page - 1) * query.pageSize
  return toPage(rows.slice(start, start + query.pageSize), query, rows.length)
}

// --- Weekly windows: availability rules and branch hours ---

export const MINUTES_PER_DAY = 1440
/** Windows in one week: three a day, every day. */
export const MAX_WEEKLY_WINDOWS = 21

/**
 * One weekly window in a branch's local time. `weekday` is ISO 8601: 1 = Monday … 7 = Sunday.
 * `endMinute` before `startMinute` runs past midnight into the next day (22:00–02:00); the window
 * belongs to the day it starts on. `endMinute: 1440` is midnight at the end of the day. Overlaps
 * between windows are checked by the server, which names the window.
 */
export interface WeeklyWindow {
  weekday: number
  startMinute: number
  endMinute: number
}

const minuteOfDay = (min: number, max: number) => v.pipe(v.number(), v.integer('Must be whole minutes'), v.minValue(min), v.maxValue(max))

export const weeklyWindowSchema = v.pipe(
  v.strictObject({
    weekday: v.pipe(v.number(), v.integer(), v.minValue(1, 'Must be 1 (Monday) to 7 (Sunday)'), v.maxValue(7, 'Must be 1 (Monday) to 7 (Sunday)')),
    startMinute: minuteOfDay(0, MINUTES_PER_DAY - 1),
    endMinute: minuteOfDay(1, MINUTES_PER_DAY),
  }),
  v.forward(v.check(w => w.startMinute !== w.endMinute, 'Must end at a different time than it starts'), ['endMinute']),
)

/** A weekly window as saved (branch hours, availability rules): an output, so without the input's checks. */
export const weeklyWindowOutputSchema = v.object({ weekday: v.number(), startMinute: v.number(), endMinute: v.number() })

/**
 * A delete's input (`DELETE …?version=`, D200), for a route with `inputStructure: 'detailed'`: in
 * oRPC's compact input every method but GET reads its fields from the body, which a DELETE doesn't
 * have here. The app's client still passes it flat (`{ tableId, version }`); `contractRequest`
 * sends the rest of a DELETE's input as the query.
 */
export function deleteAtVersion<P extends v.ObjectEntries>(params: P) {
  return v.object({ params: v.object(params), query: deleteVersionQuerySchema })
}

type PathValues<P extends v.ObjectEntries> = { [K in keyof P]: v.InferOutput<P[K]> }
type PathInputs<P extends v.ObjectEntries> = { [K in keyof P]: v.InferInput<P[K]> }
type ObjectPipe = v.GenericSchema & { pipe: readonly [v.ObjectSchema<v.ObjectEntries, undefined> | v.StrictObjectSchema<v.ObjectEntries, undefined>, ...unknown[]] }

/**
 * `withPath` for a body schema with checks across its fields (`v.pipe(v.strictObject(…), v.check(…))`):
 * the path's parameters join the object, and the checks run after it as before.
 */
export function withPathPipe<P extends v.ObjectEntries, S extends ObjectPipe>(params: P, schema: S) {
  const [object, ...actions] = schema.pipe
  const pipe = v.pipe as unknown as (...items: unknown[]) => unknown
  return pipe(withPath(params, object), ...actions) as v.GenericSchema<v.InferInput<S> & PathInputs<P>, v.InferOutput<S> & PathValues<P>>
}

/**
 * A text file the browser saves (a report's CSV, D111), for a route with `outputStructure:
 * 'detailed'`: the handler answers `{ headers, body: new File([text], name, { type })}`. oRPC sends
 * the file as it is, with its type and the `content-disposition` given here (else `inline`), and
 * the document lists the answer under `mediaType` (the `metadata` is what the JSON Schema shows).
 * The app's client receives the file's text (`apiClient` types it `string`), and an error as our
 * usual body: a binary file would need another client type, and none is served this way.
 */
export function textFileDownload(mediaType: string) {
  return v.object({
    headers: v.object({ 'content-disposition': v.string(), 'cache-control': v.string() }),
    body: v.pipe(v.blob(), v.metadata({ type: 'string', contentMediaType: mediaType })),
  })
}
