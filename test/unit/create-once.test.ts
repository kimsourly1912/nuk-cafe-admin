import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../app/utils/api-error'
import { createOnce } from '../../app/utils/create-once'

const mismatch = () => new ApiError('This key was used for another request.', { kind: 'validation', status: 422, code: 'IDEMPOTENCY_MISMATCH' })

/** A server that made a record from `saved` under the key, and refuses any other body with it. */
function server(saved?: string) {
  return vi.fn(async (body: string, _key: string) => {
    if (saved !== undefined && body !== saved) throw mismatch()
    return `record of ${body}`
  })
}

describe('createOnce', () => {
  it('sends the body once with its key when nothing is unanswered', async () => {
    const send = server()
    expect(await createOnce({ body: 'Latte', key: 'k', unanswered: [] }, send)).toEqual({ record: 'record of Latte' })
    expect(send.mock.calls).toEqual([['Latte', 'k']])
  })

  it('finds the record an unanswered try made, with the same key, and names that try', async () => {
    const send = server('Late')
    expect(await createOnce({ body: 'Latte', key: 'k', unanswered: ['Lat', 'Late'] }, send)).toEqual({ record: 'record of Late', earlier: 'Late' })
    expect(send.mock.calls).toEqual([['Latte', 'k'], ['Lat', 'k'], ['Late', 'k']])
  })

  it('passes on a mismatch no try explains, and any other refusal at once', async () => {
    await expect(createOnce({ body: 'Latte', key: 'k', unanswered: ['Lat'] }, server('Mocha'))).rejects.toMatchObject({ code: 'IDEMPOTENCY_MISMATCH' })
    const send = vi.fn(async () => {
      throw new ApiError('Can\'t reach the server.', { kind: 'network', status: 0 })
    })
    await expect(createOnce({ body: 'Latte', key: 'k', unanswered: ['Lat'] }, send)).rejects.toMatchObject({ kind: 'network', status: 0 })
    expect(send).toHaveBeenCalledTimes(1)
  })
})
