import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import type { MyCafeRequest } from '#shared/contracts/cafe-requests'
import { createCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { shownRequest } from '~/utils/cafe-requests'
import { canRequest, emptyRequestForm, requestFormSchema, toRequestBody } from '../schemas/request-form'

// Request a cafe (D288): the form's rules and what Your cafes shows of the account's requests.

const request = (status: MyCafeRequest['status'], id = status): MyCafeRequest => ({
  id, cafeName: 'Bean', slug: 'bean', branchName: 'Main', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null,
  status, message: null, cafe: null, createdAt: '2026-11-28T00:00:00.000Z', decidedAt: null, version: 1,
})

describe('the request form', () => {
  it('needs a phone, and sends it as E.164 with a blank note as none', () => {
    const form = { ...emptyRequestForm(), cafeName: ' Brown Bean ', slug: 'Brown-Bean' }
    expect(v.safeParse(requestFormSchema, form).issues?.map(issue => issue.message)).toEqual(['Phone is required'])
    const filled = { ...form, contactPhone: '012 345 678', note: '  ' }
    // What the browser sends, a blank note as `null`, is what the server takes.
    expect(v.parse(createCafeRequestSchema, toRequestBody(filled)).note).toBeNull()
    expect(v.safeParse(requestFormSchema, filled).success).toBe(true)
    expect(toRequestBody(filled)).toEqual({ cafeName: 'Brown Bean', slug: 'brown-bean', branchName: 'Main branch', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null })
  })

  it('refuses a phone that isn\'t one, and a reserved address', () => {
    expect(v.safeParse(requestFormSchema, { ...emptyRequestForm(), cafeName: 'A', slug: 'abc', contactPhone: '12' }).success).toBe(false)
    expect(v.safeParse(requestFormSchema, { ...emptyRequestForm(), cafeName: 'A', slug: 'admin', contactPhone: '012 345 678' }).success).toBe(false)
  })
})

describe('Your cafes and the requests', () => {
  it('shows the newest while it waits or after a rejection; never an approved or withdrawn one', () => {
    expect(shownRequest([request('pending'), request('rejected')])?.status).toBe('pending')
    expect(shownRequest([request('rejected')])?.status).toBe('rejected')
    expect(shownRequest([request('approved'), request('rejected')])).toBeUndefined()
    expect(shownRequest([request('withdrawn')])).toBeUndefined()
    expect(shownRequest([])).toBeUndefined()
  })

  it('offers a new request only while none waits', () => {
    expect(canRequest([])).toBe(true)
    expect(canRequest([request('rejected'), request('withdrawn')])).toBe(true)
    expect(canRequest([request('pending')])).toBe(false)
  })
})
