import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearApiQueries, invalidateInThisTab, queryAge, queryReusable, queryRunning, queryStarted, registerQuery } from '../../app/utils/invalidate'

afterEach(() => vi.unstubAllGlobals())

describe('query freshness', () => {
  it.each([
    { newerOk: true, olderFirst: true },
    { newerOk: false, olderFirst: true },
    { newerOk: true, olderFirst: false },
    { newerOk: false, olderFirst: false },
  ])('only the newest result counts (successful: $newerOk, older settles first: $olderFirst)', ({ newerOk, olderFirst }) => {
    const key = `menu:${crypto.randomUUID()}`
    const older = queryStarted(key)
    const newer = queryStarted(key)
    expect(older.isCurrent()).toBe(false)
    expect(newer.isCurrent()).toBe(true)

    if (olderFirst) {
      older.settle(!newerOk)
      expect(queryRunning(key)).toBe(true)
      expect(queryAge(key)).toBe(Infinity)
      expect(queryReusable(key)).toBe(true)
    }
    newer.settle(newerOk)
    if (!olderFirst) older.settle(!newerOk)

    expect(queryRunning(key)).toBe(false)
    expect(queryReusable(key)).toBe(newerOk)
    expect(Number.isFinite(queryAge(key))).toBe(newerOk)
  })

  it.each([true, false])('ignores a read settled just after invalidation (successful: %s)', async (ok) => {
    const key = `orders:${crypto.randomUUID()}`
    vi.stubGlobal('useNuxtApp', () => ({ payload: { data: {} } }))
    const read = queryStarted(key)
    const flushing = invalidateInThisTab(['orders'])
    expect(read.isCurrent()).toBe(false)
    read.settle(ok)
    await flushing
    expect(queryReusable(key)).toBe(false)
    expect(queryAge(key)).toBe(Infinity)
    queryStarted(key).settle(true)
    expect(queryReusable(key)).toBe(true)
  })

  it('cancels an in-flight first load at the session boundary before it has a payload', () => {
    const key = `account:${crypto.randomUUID()}`
    const read = queryStarted(key)
    const clear = vi.fn(() => read.settle())
    vi.stubGlobal('useNuxtApp', () => ({ payload: { data: {} } }))
    const unregister = registerQuery({ key: () => key, refresh: async () => {}, clear, pending: () => true })
    try {
      expect(clearApiQueries(name => name === key)).toEqual([key])
      expect(clear).toHaveBeenCalledOnce()
      read.settle(true)
      expect(read.isCurrent()).toBe(false)
      expect(queryReusable(key)).toBe(false)
    }
    finally {
      unregister()
    }
  })

  it('keeps previous freshness when the current refresh is cancelled', () => {
    const key = `menu:${crypto.randomUUID()}`
    queryStarted(key).settle(true)
    queryStarted(key).settle()
    expect(queryRunning(key)).toBe(false)
    expect(queryReusable(key)).toBe(true)
    expect(Number.isFinite(queryAge(key))).toBe(true)
  })
})
