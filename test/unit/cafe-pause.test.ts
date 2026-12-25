import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { CAFE_PAUSED_HEADER, pageOpensWhilePaused } from '#shared/contracts/paused-cafe'
import { useCafePause } from '../../app/composables/useCafePause'

const answer = (status: number, options: { path?: string, header?: boolean, code?: string } = {}) => ({
  ok: status < 400,
  url: `https://cafe.example${options.path ?? '/api/c/nuk/counter/b1/orders'}`,
  headers: new Headers(options.header ? { [CAFE_PAUSED_HEADER]: '1' } : {}),
  _data: options.code ? { data: { code: options.code } } : undefined,
})

describe('useCafePause (D320)', () => {
  beforeEach(() => {
    const states = new Map<string, unknown>()
    vi.stubGlobal('useState', (key: string, init: () => unknown) => {
      if (!states.has(key)) states.set(key, ref(init()))
      return states.get(key)
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('learns of a pause from an answer that still works or from a refusal, and of Resume from the next plain answer', () => {
    const { paused, noteResponse } = useCafePause()
    noteResponse(answer(200))
    expect(paused.value).toBe(false)
    noteResponse(answer(200, { header: true }))
    expect(paused.value).toBe(true)
    noteResponse(answer(200))
    expect(paused.value).toBe(false)
    noteResponse(answer(403, { code: 'TENANT_SUSPENDED' }))
    expect(paused.value).toBe(true)
  })

  it('a refusal in a paused cafe keeps it paused; other failures and other routes say nothing', () => {
    const { paused, noteResponse } = useCafePause()
    noteResponse(answer(409, { header: true, code: 'VERSION_CONFLICT' }))
    expect(paused.value).toBe(true)
    noteResponse(answer(500))
    noteResponse(answer(429, { code: 'RATE_LIMITED' }))
    noteResponse(answer(200, { path: '/api/cafes/nuk' }))
    noteResponse(answer(200, { path: '/api/auth/get-session' }))
    expect(paused.value).toBe(true)
  })
})

describe('the pages of a paused cafe', () => {
  it('open for its existing orders only', () => {
    for (const path of ['/counter', '/counter/', '/counter/sign-in', '/counter/b1', '/counter/b1/finished', '/orders', '/orders/o1', '/admin/login', '/admin/reports/orders']) expect(pageOpensWhilePaused(`/c/nuk${path}`), path).toBe(true)
    for (const path of ['', '/', '/checkout', '/counter/b1/sold-out', '/counter/b1/tables', '/counter/b1/reports/orders', '/admin', '/admin/products', '/admin/reports/summary', '/admin/reports/orders/x', '/explore']) expect(pageOpensWhilePaused(`/c/nuk${path}`), path).toBe(false)
  })
})
