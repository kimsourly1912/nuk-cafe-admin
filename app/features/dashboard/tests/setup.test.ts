import { describe, expect, it } from 'vitest'
import type { AdminSetupStep } from '~/types/admin-setup'
import { readOnce, requiredLeft, setupRows } from '../utils/setup'

const step = (id: string, optional = false): AdminSetupStep => ({ id, label: id, description: '', page: `/admin/${id}`, optional, check: async () => true })
const done = (value: boolean | null): PromiseSettledResult<boolean | null> => ({ status: 'fulfilled', value })
const failed: PromiseSettledResult<boolean | null> = { status: 'rejected', reason: new Error('offline') }

describe('Set up your cafe (D155)', () => {
  it('lists what to do first (required, then optional), then what is done, each in the listed order', () => {
    const steps = [step('hours'), step('menu'), step('khqr', true), step('rate'), step('logo', true)]
    const rows = setupRows(steps, [done(true), done(false), done(false), done(false), done(true)])
    expect(rows.map(row => `${row.step.id}:${row.state}`)).toEqual(['menu:todo', 'rate:todo', 'khqr:todo', 'hours:done', 'logo:done'])
  })

  it('leaves out a step that doesn\'t apply here, and says when a check failed', () => {
    const rows = setupRows([step('telegram', true), step('menu')], [done(null), failed])
    expect(rows.map(row => `${row.step.id}:${row.state}`)).toEqual(['menu:failed'])
  })

  it('a failed required check still counts as left to do; optional ones never do', () => {
    expect(requiredLeft(setupRows([step('menu')], [failed]))).toBe(true)
    expect(requiredLeft(setupRows([step('menu'), step('logo', true)], [done(true), done(false)]))).toBe(false)
  })
})

describe('a checklist run reads each address once', () => {
  it('shares one request between steps asking for the same address and query', async () => {
    const asked: string[] = []
    const read = readOnce(async (path, options) => {
      asked.push(`${path} ${JSON.stringify(options.query ?? {})}`)
      return { path }
    })
    const [a, b] = await Promise.all([read('/admin/menu/items/counts'), read('/admin/menu/items/counts')])
    expect(a).toBe(b)
    await read('/admin/staff', { query: { pageSize: 1 } })
    await read('/admin/staff', { query: { pageSize: 1 } })
    await read('/admin/staff', { query: { pageSize: 2 } })
    expect(asked).toEqual(['/admin/menu/items/counts {}', '/admin/staff {"pageSize":1}', '/admin/staff {"pageSize":2}'])
  })

  it('shares a failure too, and a new run asks again', async () => {
    let calls = 0
    const fetch = async () => {
      calls++
      throw new Error('offline')
    }
    const read = readOnce(fetch)
    const results = await Promise.allSettled([read('/admin/khqr'), read('/admin/khqr')])
    expect(results.map(result => result.status)).toEqual(['rejected', 'rejected'])
    expect(calls).toBe(1)
    await expect(readOnce(fetch)('/admin/khqr')).rejects.toThrow('offline')
    expect(calls).toBe(2)
  })
})
