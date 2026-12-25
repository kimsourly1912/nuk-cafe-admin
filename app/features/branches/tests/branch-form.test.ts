import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import type { BranchSettings } from '#shared/contracts/branches'
import { branchFormSchema, copyDay, formFieldOf, isClosedAllWeek, mergeBranchForm, newBranchFormSchema, newWindow, toBranchForm, toCreateBranchBody, toHours, toUpdateBranchBody } from '../schemas/branch-form'

const settings = (hours: BranchSettings['hours']): BranchSettings => ({
  id: 'b-1',
  name: 'Main branch',
  timezone: 'Asia/Phnom_Penh',
  timezoneLocked: false,
  address: null,
  phone: '+85512345678',
  latitude: null,
  longitude: null,
  status: 'active',
  hours,
  openNow: false,
  today: 1,
  pause: { branchId: 'b-1', pausedUntil: null, reason: null, pausedByName: null },
  version: 4,
})
const w = (weekday: number, startMinute: number, endMinute: number) => ({ weekday, startMinute, endMinute })
const errorsOf = (form: unknown) => (v.safeParse(branchFormSchema, form).issues ?? []).map(issue => `${v.getDotPath(issue)}: ${issue.message}`)

describe('reload after a branch settings conflict', () => {
  it('combines edits to different days and keeps the newer details', () => {
    const base = toBranchForm(settings([w(1, 480, 1140), w(2, 480, 1140)]))
    const mine = toBranchForm(settings([w(1, 480, 1140)]))
    mine.name = 'Riverside'
    const theirs = toBranchForm({ ...settings([w(1, 480, 1020), w(2, 480, 1140)]), address: 'Main Street' })
    const { merged, overlap } = mergeBranchForm(base, mine, theirs)
    expect(overlap).toEqual([])
    expect(toUpdateBranchBody(merged, 5)).toMatchObject({
      name: 'Riverside', address: 'Main Street', version: 5, hours: [w(1, 480, 1020)],
    })
    expect(toHours(theirs)).toHaveLength(2)
  })

  it('names overlapping days and keeps phone and pin pairs together', () => {
    const base = toBranchForm(settings([w(1, 480, 1140)]))
    const mine = toBranchForm(settings([w(1, 480, 1020)]))
    const theirs = toBranchForm(settings([w(1, 480, 1080)]))
    mine.phone = '12 345 679'
    theirs.phoneCountry = 'HK'
    mine.latitude = '11'
    theirs.longitude = '104'
    mine.name = 'Central'
    theirs.name = 'Central'
    const { merged, overlap } = mergeBranchForm(base, mine, theirs)
    expect(overlap).toEqual(['Phone', 'Map pin', 'Monday'])
    expect(merged).toEqual(mine)
  })
})

describe('branch form', () => {
  it('opens each day with its windows; closed days keep default times', () => {
    const form = toBranchForm(settings([w(1, 480, 1140), w(1, 1200, 1320), w(5, 1080, 120), w(6, 0, 1440)]))
    expect(form).toMatchObject({ name: 'Main branch', timezone: 'Asia/Phnom_Penh', address: '', phone: '12 345 678', phoneCountry: 'KH' })
    expect(form.days[0]).toEqual({ open: true, windows: [{ start: 480, end: 1140 }, { start: 1200, end: 1320 }] })
    expect(form.days[1]).toEqual({ open: false, windows: [{ start: 480, end: 1140 }] })
    expect(form.days[4]).toEqual({ open: true, windows: [{ start: 1080, end: 120 }] })
    // Midnight at the end of the day shows as 12:00 AM (0).
    expect(form.days[5]).toEqual({ open: true, windows: [{ start: 0, end: 0 }] })
  })

  it('sends the complete draft: open days only, 12:00 AM as the end of the day, blanks as null', () => {
    const form = toBranchForm(settings([w(6, 0, 1440)]))
    form.days[0] = { open: true, windows: [{ start: 420, end: 1140 }] }
    form.address = '  '
    expect(toUpdateBranchBody(form, 4)).toEqual({
      version: 4,
      name: 'Main branch',
      timezone: 'Asia/Phnom_Penh',
      address: null,
      phone: '+85512345678',
      hours: [w(1, 420, 1140), w(6, 0, 1440)],
    })
  })

  it('checks open days only: times required, closing different from opening', () => {
    const form = toBranchForm(settings([]))
    expect(errorsOf(form)).toEqual([])
    form.days[0] = { open: true, windows: [{ start: 480, end: undefined }, { start: 600, end: 600 }] }
    form.days[1] = { open: false, windows: [{ start: undefined, end: undefined }] }
    expect(errorsOf(form)).toEqual(['days.0.windows.0.end: Closing time is required', 'days.0.windows.1.end: Must close at a different time than it opens'])
    expect(errorsOf({ ...form, name: ' ', days: form.days.map(() => ({ open: false, windows: [] })) })).toEqual(['name: Name is required'])
  })

  it('reads the phone for its country, sends it as E.164, and names a wrong one on the field (D127)', () => {
    const form = toBranchForm(settings([]))
    form.phone = '9123 4567'
    form.phoneCountry = 'HK'
    expect(errorsOf(form)).toEqual([])
    expect(toUpdateBranchBody(form, 4).phone).toBe('+85291234567')
    form.phone = '1234'
    expect(errorsOf(form)).toEqual(['phone: Enter a valid Hong Kong phone number'])
    form.phone = '  '
    expect(errorsOf(form)).toEqual([])
    expect(toUpdateBranchBody(form, 4).phone).toBeNull()
  })

  it('shows a phone saved as free text before D127 as it is, to be fixed on the next save', () => {
    const form = toBranchForm({ ...settings([]), phone: 'ask at the counter' })
    expect(form).toMatchObject({ phone: 'ask at the counter', phoneCountry: 'KH' })
    expect(errorsOf(form)).toEqual(['phone: Enter a valid Cambodian phone number'])
  })

  it('maps the server\'s hours.N to the window it names, counting open days only', () => {
    const form = toBranchForm(settings([w(1, 480, 600), w(1, 660, 900), w(3, 480, 900)]))
    expect(formFieldOf(form, 'hours.2')).toBe('days.2.windows.0.end')
    expect(formFieldOf(form, 'hours.1')).toBe('days.0.windows.1.end')
    expect(formFieldOf(form, 'timezone')).toBe('timezone')
  })

  it('copies a day onto others, as copies', () => {
    const form = toBranchForm(settings([w(1, 480, 1140)]))
    copyDay(form, 0, [1, 2, 3, 4])
    expect(toHours(form).map(x => x.weekday)).toEqual([1, 2, 3, 4, 5])
    form.days[1]!.windows[0]!.start = 500
    expect(form.days[0]!.windows[0]!.start).toBe(480)
    // Copying a closed day closes the others.
    copyDay(form, 6, [0])
    expect(form.days[0]!.open).toBe(false)
  })

  it('adds a window after the day\'s last one; knows a week with no open day', () => {
    expect(newWindow({ open: true, windows: [{ start: 480, end: 720 }] })).toEqual({ start: 720, end: 840 })
    expect(newWindow({ open: true, windows: [] })).toEqual({ start: 480, end: 1140 })
    expect(newWindow({ open: true, windows: [{ start: 1320, end: 1380 }] })).toEqual({ start: 1380, end: 1439 })
    expect(isClosedAllWeek(toBranchForm(settings([])))).toBe(true)
    expect(isClosedAllWeek(toBranchForm(settings([w(2, 0, 60)])))).toBe(false)
  })
})

describe('add branch form (D197)', () => {
  it('needs a name and a time zone, and sends the name trimmed', () => {
    const result = v.safeParse(newBranchFormSchema, { name: ' ', timezone: '' })
    expect(result.success ? {} : v.flatten(result.issues).nested).toEqual({ name: ['Name is required'], timezone: ['Choose a time zone'] })
    expect(toCreateBranchBody({ name: ' Riverside ', timezone: 'Asia/Phnom_Penh' })).toEqual({ name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  })
})
