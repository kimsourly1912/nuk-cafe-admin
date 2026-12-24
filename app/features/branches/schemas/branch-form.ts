import * as v from 'valibot'
import { mergeFormChanges } from '~/utils/form-value'
import type { BranchSettings, CreateBranchInput, UpdateBranchSettingsInput } from '#shared/contracts/branches'
import { BRANCH_ADDRESS_MAX, BRANCH_NAME_MAX, latitudeSchema, longitudeSchema } from '#shared/contracts/branches'
import type { WeeklyWindow } from '#shared/contracts/common'
import { MINUTES_PER_DAY } from '#shared/contracts/common'
import type { PhoneCountry } from '#shared/contracts/phone'
import { DEFAULT_PHONE_COUNTRY, parsePhone, PHONE_COUNTRIES } from '#shared/contracts/phone'

/**
 * The Branch settings draft (D91, page-patterns §3: one draft, one Save). Hours are edited per day,
 * Monday first: open or closed, and up to three windows (minutes after midnight in the branch's
 * timezone; an end before the start runs past midnight, 12:00 AM is the end of the day). A closed
 * day keeps its times, so switching it back on restores them.
 */

export const MAX_DAY_WINDOWS = 3
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
/** A new or closed day's times: 8:00 AM – 7:00 PM. */
const DEFAULT_WINDOW = { start: 480, end: 1140 }

export interface DayWindow {
  /** Minutes after midnight; `undefined` until entered. */
  start?: number
  end?: number
}

export interface DayHours {
  open: boolean
  windows: DayWindow[]
}

export interface BranchForm {
  name: string
  timezone: string
  address: string
  latitude: string
  longitude: string
  /** As typed, for `phoneCountry` (D127); sent as E.164. */
  phone: string
  phoneCountry: PhoneCountry
  /** Monday (index 0) to Sunday. */
  days: DayHours[]
}

/** The end as the API wants it: 12:00 AM is the end of the day. */
const apiEnd = (end: number) => (end === 0 ? MINUTES_PER_DAY : end)

const requiredMinute = (message: string) => v.pipe(
  v.optional(v.number()),
  v.check(minute => minute !== undefined, message),
)

const windowSchema = v.pipe(
  v.object({ start: requiredMinute('Opening time is required'), end: requiredMinute('Closing time is required') }),
  v.forward(v.check(w => w.start === undefined || w.end === undefined || w.start !== apiEnd(w.end), 'Must close at a different time than it opens'), ['end']),
)

/** Closed days aren't checked: their times aren't sent. */
const daySchema = v.variant('open', [
  v.object({ open: v.literal(true), windows: v.pipe(v.array(windowSchema), v.minLength(1), v.maxLength(MAX_DAY_WINDOWS)) }),
  v.object({ open: v.literal(false), windows: v.array(v.any()) }),
])

/** What's wrong with the phone, if anything: blank is fine (no phone). */
function phoneProblem(form: { phone: string, phoneCountry: PhoneCountry }): string | undefined {
  if (!form.phone.trim()) return undefined
  const result = parsePhone(form.phone, form.phoneCountry)
  return result.ok ? undefined : result.message
}

const nameField = v.pipe(v.string(), v.trim(), v.minLength(1, 'Name is required'), v.maxLength(BRANCH_NAME_MAX, `Max ${BRANCH_NAME_MAX} characters`))
const timezoneField = v.pipe(v.string(), v.minLength(1, 'Choose a time zone'))

function coordinate(value: string | undefined): number | null {
  const text = value?.trim() ?? ''
  if (!text) return null
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : Number.NaN
}

function validCoordinate(value: string | undefined, schema: typeof latitudeSchema | typeof longitudeSchema): boolean {
  const parsed = coordinate(value)
  return parsed === null || v.safeParse(schema, parsed).success
}

export const branchFormSchema = v.pipe(v.object({
  name: nameField,
  timezone: timezoneField,
  address: v.pipe(v.string(), v.maxLength(BRANCH_ADDRESS_MAX, `Max ${BRANCH_ADDRESS_MAX} characters`)),
  latitude: v.pipe(v.optional(v.string(), ''), v.check(value => validCoordinate(value, latitudeSchema), 'Enter a latitude between −90 and 90.')),
  longitude: v.pipe(v.optional(v.string(), ''), v.check(value => validCoordinate(value, longitudeSchema), 'Enter a longitude between −180 and 180.')),
  phone: v.string(),
  phoneCountry: v.picklist(PHONE_COUNTRIES.map(country => country.code)),
  days: v.pipe(v.array(daySchema), v.length(7)),
}), v.forward(
  v.partialCheck([['phone'], ['phoneCountry']], form => !phoneProblem(form), issue => phoneProblem(issue.input as { phone: string, phoneCountry: PhoneCountry }) ?? ''),
  ['phone'],
), v.forward(
  v.partialCheck([['latitude'], ['longitude']], form => (coordinate(form.latitude) === null) === (coordinate(form.longitude) === null), 'Enter both coordinates, or leave both blank.'),
  ['latitude'],
))

/** The draft for these settings: each day open with its windows, or closed with the default times. */
export function toBranchForm(settings: BranchSettings): BranchForm {
  const days = WEEKDAY_NAMES.map((_, i) => {
    const windows = settings.hours
      .filter(window => window.weekday === i + 1)
      .map(window => ({ start: window.startMinute, end: window.endMinute % MINUTES_PER_DAY }))
    return windows.length ? { open: true, windows } : { open: false, windows: [{ ...DEFAULT_WINDOW }] }
  })
  // A saved number shows without its country code; one saved as free text before D127 shows as it is.
  const saved = settings.phone ? parsePhone(settings.phone) : undefined
  const phone = saved?.ok ? { phone: saved.local, phoneCountry: saved.country } : { phone: settings.phone ?? '', phoneCountry: DEFAULT_PHONE_COUNTRY }
  return { name: settings.name, timezone: settings.timezone, address: settings.address ?? '', latitude: settings.latitude?.toString() ?? '', longitude: settings.longitude?.toString() ?? '', ...phone, days }
}

/** Keep each edited day independently. Phone numbers and map coordinates move as pairs. */
export function mergeBranchForm(base: BranchForm, mine: BranchForm, theirs: BranchForm) {
  const split = ({ days, ...details }: BranchForm) => ({
    details,
    hours: Object.fromEntries(days.map((day, i) => [WEEKDAY_NAMES[i]!, day] as const)),
  })
  const original = split(base)
  const draft = split(mine)
  const latest = split(theirs)
  const details = mergeFormChanges({
    base: original.details,
    mine: draft.details,
    theirs: latest.details,
    parts: [
      { label: 'Branch name', keys: ['name'] },
      { label: 'Address', keys: ['address'] },
      { label: 'Time zone', keys: ['timezone'] },
      { label: 'Phone', keys: ['phone', 'phoneCountry'] },
      { label: 'Map pin', keys: ['latitude', 'longitude'] },
    ],
  })
  const hours = mergeFormChanges({ base: original.hours, mine: draft.hours, theirs: latest.hours })
  return {
    merged: { ...details.merged, days: WEEKDAY_NAMES.map(day => hours.merged[day]!) },
    overlap: [...details.overlap, ...hours.overlap],
  }
}

/** Where each window sent in `hours` sits in the form, in the same order. */
function sentWindows(form: BranchForm) {
  return form.days.flatMap((day, dayIndex) => (day.open
    ? day.windows.map((window, windowIndex) => ({ dayIndex, windowIndex, window }))
    : []))
}

/** The week as the API takes it: every open day's windows, Monday first. Call with a validated form. */
export function toHours(form: BranchForm): WeeklyWindow[] {
  return sentWindows(form).map(({ dayIndex, window }) => ({ weekday: dayIndex + 1, startMinute: window.start!, endMinute: apiEnd(window.end!) }))
}

/** The phone to send: E.164 when it reads; else as typed, for the server to refuse. */
function toE164(form: BranchForm): string | null {
  if (!form.phone.trim()) return null
  const result = parsePhone(form.phone, form.phoneCountry)
  return result.ok ? result.e164 : form.phone.trim()
}

/** The complete draft in one request, from the version it was based on (the settings blueprint). */
export function toUpdateBranchBody(form: BranchForm, version: number, savedPin?: Pick<BranchSettings, 'latitude' | 'longitude'>): UpdateBranchSettingsInput {
  const latitude = coordinate(form.latitude)
  const longitude = coordinate(form.longitude)
  const pinChanged = savedPin && (latitude !== (savedPin.latitude ?? null) || longitude !== (savedPin.longitude ?? null))
    && form.latitude !== undefined && form.longitude !== undefined
  return {
    ...(pinChanged && { latitude, longitude }),
    version,
    name: form.name.trim(),
    timezone: form.timezone,
    address: form.address.trim() || null,
    phone: toE164(form),
    hours: toHours(form),
  }
}

/**
 * A server field as the form names it: `hours.3` (the fourth window sent) → the window's end field,
 * where an overlap is shown; other fields keep their names.
 */
export function formFieldOf(form: BranchForm, serverField: string): string {
  const match = /^hours\.(\d+)/.exec(serverField)
  if (!match) return serverField
  const place = sentWindows(form)[Number(match[1])]
  return place ? `days.${place.dayIndex}.windows.${place.windowIndex}.end` : 'days'
}

/** Copies one day's hours (open or closed, and its times) onto other days. */
export function copyDay(form: BranchForm, from: number, to: number[]) {
  const source = form.days[from]!
  for (const day of to) {
    form.days[day] = { open: source.open, windows: source.windows.map(window => ({ ...window })) }
  }
}

/** A new window for a day: after its last one, else the default times. */
export function newWindow(day: DayHours): DayWindow {
  const last = day.windows.at(-1)
  if (last?.end === undefined) return { ...DEFAULT_WINDOW }
  const start = last.end % MINUTES_PER_DAY
  return { start, end: Math.min(start + 120, MINUTES_PER_DAY - 1) }
}

/** Whether the draft keeps the branch closed every day (customers can't order then, D45). */
export const isClosedAllWeek = (form: BranchForm) => form.days.every(day => !day.open)

/** Add branch (D197): only its name and clock; the rest is set on its page afterwards. */
export interface NewBranchForm {
  name: string
  timezone: string
}

export const newBranchFormSchema = v.object({ name: nameField, timezone: timezoneField })

export function toCreateBranchBody(form: NewBranchForm): CreateBranchInput {
  return { name: form.name.trim(), timezone: form.timezone }
}
