import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '~/utils/api-error'
import { isScreenStale, latestAfter, sendAndReadBack, UnconfirmedChange } from '../utils/read-back'

interface Account { banned: boolean, version: number }

const refused = (status: number, code: string) => ApiError.fromResponse(status, { data: { code, message: `${code} message` } })
const offline = new ApiError('Offline', { kind: 'network', status: 0 })

function ban(options: { send: () => Promise<Account>, read?: () => Promise<Account> }) {
  const send = vi.fn(options.send)
  const read = vi.fn(options.read ?? (async () => ({ banned: false, version: 2 })))
  const result = sendAndReadBack<Account, Account>({ send, read, isDone: latest => latest.banned, toResult: latest => latest, states: { done: 'Dara is banned', notDone: 'Dara isn\'t banned' } })
  return { send, read, result }
}
const failure = (result: Promise<unknown>) => result.then(() => undefined, error => error as ApiError)

describe('sendAndReadBack', () => {
  it('returns the answer without reading anything', async () => {
    const { result, read } = ban({ send: async () => ({ banned: true, version: 2 }) })
    expect(await result).toEqual({ banned: true, version: 2 })
    expect(read).not.toHaveBeenCalled()
  })

  it.each([
    ['no connection', offline],
    ['no answer in time', new ApiError('Slow', { kind: 'timeout', status: 0 })],
    ['a server error', refused(500, 'INTERNAL')],
  ])('%s: the record says whether it worked, and it is sent once', async (_, lost) => {
    const worked = ban({ send: () => Promise.reject(lost), read: async () => ({ banned: true, version: 3 }) })
    expect(await worked.result).toEqual({ banned: true, version: 3 })
    expect(worked.send).toHaveBeenCalledTimes(1)

    const didNot = ban({ send: () => Promise.reject(lost) })
    const error = await failure(didNot.result)
    expect(error).toBeInstanceOf(UnconfirmedChange)
    expect(error!.message).toBe('No answer came, and Dara isn\'t banned now. You can try again.')
    expect(latestAfter(error!, { banned: false, version: 1 })).toEqual({ banned: false, version: 2 })
    expect(didNot.send).toHaveBeenCalledTimes(1)
  })

  it('changed meanwhile: says what it is now, never as this try\'s success', async () => {
    const conflict = refused(409, 'VERSION_CONFLICT')
    const done = ban({ send: () => Promise.reject(conflict), read: async () => ({ banned: true, version: 3 }) })
    expect((await failure(done.result))!.message).toBe('Dara is banned already, by an earlier try or someone else.')
    const notDone = ban({ send: () => Promise.reject(conflict) })
    expect((await failure(notDone.result))!.message).toBe('Something else changed meanwhile, and Dara isn\'t banned now. Check what\'s here, then try again.')
    expect([done.send, notDone.send].map(send => send.mock.calls.length)).toEqual([1, 1])
  })

  it('the record can\'t be read either: says it may have worked, and keeps the older one', async () => {
    const { result, send } = ban({ send: () => Promise.reject(offline), read: () => Promise.reject(offline) })
    const error = await failure(result)
    expect(error!.message).toMatch(/^It may have worked/)
    expect(latestAfter(error!, { banned: false, version: 1 })).toEqual({ banned: false, version: 1 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it.each([refused(409, 'LAST_OWNER'), refused(403, 'FORBIDDEN'), refused(422, 'VALIDATION_FAILED')])('$code: the server\'s own answer, nothing read', async (own) => {
    const { result, read } = ban({ send: () => Promise.reject(own) })
    await expect(result).rejects.toBe(own)
    expect(read).not.toHaveBeenCalled()
  })

  it('a session that ended while reading stays silent', async () => {
    const aborted = new ApiError('Cancelled', { kind: 'aborted', status: 0 })
    const { result } = ban({ send: () => Promise.reject(offline), read: () => Promise.reject(aborted) })
    await expect(result).rejects.toBe(aborted)
  })
})

it('reads the page again after a lost or conflicting answer only', () => {
  expect([offline, refused(500, 'INTERNAL'), refused(409, 'VERSION_CONFLICT'), refused(409, 'ALREADY_BANNED')].map(isScreenStale)).toEqual([true, true, true, true])
  expect([refused(403, 'FORBIDDEN'), refused(422, 'VALIDATION_FAILED')].map(isScreenStale)).toEqual([false, false])
})
