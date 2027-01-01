import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import { banAccountSchema } from '#shared/contracts/accounts'
import { counterPauseContract } from '#shared/contracts/branches'
import { timestampSchema } from '#shared/contracts/common'
import { createPostsSchema } from '#shared/contracts/marketing'
import { createPromotionSchema } from '#shared/contracts/menu-promotions'
import { sendReportSchema } from '#shared/contracts/notifications'
import { recordKhqrReturnSchema } from '#shared/contracts/orders'
import { activityQuerySchema } from '#shared/contracts/platform-activity'
import { reportPeriodQuerySchema } from '#shared/contracts/reports'

const id = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'
const promotion = { name: 'Lunch', discount: { kind: 'percent', percent: 10 }, scope: 'menu', startsOn: '2027-02-01' }
const report = { report: { kind: 'summary', query: {} }, destinationId: id }

/** Whether each input takes a value, by what it is for. */
const DATES: [string, (date: string) => boolean][] = [
  ['a report\'s first day', from => v.is(reportPeriodQuerySchema, { branchId: id, from, to: '2027-03-05' })],
  ['a report\'s last day', to => v.is(reportPeriodQuerySchema, { branchId: id, from: '2027-02-01', to })],
  ['a promotion\'s first day', startsOn => v.is(createPromotionSchema, { ...promotion, startsOn })],
  ['a promotion\'s last day', endsOn => v.is(createPromotionSchema, { ...promotion, endsOn })],
  ['Activity\'s first day', from => v.is(activityQuerySchema, { from })],
  ['Activity\'s last day', to => v.is(activityQuerySchema, { to })],
]
const TIMESTAMPS: [string, (at: string) => boolean][] = [
  ['a scheduled post', at => v.is(createPostsSchema, { channelIds: [id], caption: 'Hello', at })],
  ['a ban\'s end', until => v.is(banAccountSchema, { version: 1, reason: 'Spam', until })],
  ['returned money', returnedAt => v.is(recordKhqrReturnSchema, { version: 1, method: 'khqr', currency: 'USD', amount: 100, returnedAt, note: 'Paid twice' })],
  ['a report\'s preview', asOf => v.is(sendReportSchema, { ...report, preview: { asOf, fingerprint: 'a'.repeat(64) } })],
  ['the pause to end', expectedUntil => v.is(counterPauseContract.resume['~orpc'].inputSchema!, { slug: 'nuk', branchId: id, expectedUntil })],
]

describe('a day that doesn\'t exist is refused', () => {
  it.each(DATES)('%s', (_, takes) => {
    expect(['2027-02-28', '2027-02-29', '2027-02-31'].map(takes)).toEqual([true, false, false])
  })

  it.each(TIMESTAMPS)('%s', (_, takes) => {
    expect(['2027-02-28T10:00:00.000Z', '2027-02-29T10:00:00.000Z', '2027-02-31T10:00:00+07:00'].map(takes)).toEqual([true, false, false])
  })
})

it('a time keeps every offset, also one that puts it on another day in UTC', () => {
  const offsets = ['Z', '+07:00', '+0700', '-23:59', '+14:00', '+05:45']
  for (const offset of offsets) {
    expect(v.is(timestampSchema(), `2027-03-01T00:30:00${offset}`), offset).toBe(true)
    expect(v.is(timestampSchema(), `2028-02-29 23:30:00.123${offset}`), offset).toBe(true)
    expect(v.is(timestampSchema(), `2027-02-29T23:30:00${offset}`), offset).toBe(false)
  }
})

describe('an offset Date can\'t read, of hours only or after a space, is refused', () => {
  it.each(TIMESTAMPS)('%s', (_, takes) => {
    expect(['2027-02-28T10:00:00+07:00', '2027-02-28T10:00:00+07', '2027-02-28T10:00:00 +05:45'].map(takes)).toEqual([true, false, false])
  })

  it('with the field\'s own message', () => {
    const { issues } = v.safeParse(timestampSchema('Enter when'), '2027-02-28T10:00:00+07')
    expect(issues?.map(issue => issue.message)).toEqual(['Enter when'])
  })
})
