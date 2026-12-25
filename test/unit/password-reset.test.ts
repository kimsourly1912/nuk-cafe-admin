import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '~/utils/api-error'
import { isResetUncertain, RESET_UNCERTAIN_MESSAGE, sendPasswordReset } from '~/utils/password-reset'

const refused = (status: number, code: string) => ApiError.fromResponse(status, { data: { code, message: `${code} message`, requestId: 'req-1' } })

describe('sendPasswordReset', () => {
  it('returns the answer', async () => {
    expect(await sendPasswordReset(async () => 'done')).toBe('done')
  })

  it.each([
    ['no connection', new ApiError('Offline', { kind: 'network', status: 0 })],
    ['no answer in time', new ApiError('Slow', { kind: 'timeout', status: 0 })],
    ['a server error', refused(500, 'INTERNAL')],
    ['the account changed', refused(409, 'VERSION_CONFLICT')],
  ])('%s: says the password may have been changed, and never sends it again', async (_, failure) => {
    const send = vi.fn().mockRejectedValue(failure)
    const error = await sendPasswordReset(send).catch(e => e as ApiError)
    expect(error).toMatchObject({ message: RESET_UNCERTAIN_MESSAGE, kind: failure.kind, status: failure.status, code: failure.code })
    expect(isResetUncertain(error as ApiError)).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it.each([refused(409, 'STAFF_OWN_PASSWORD'), refused(403, 'FORBIDDEN'), refused(404, 'NOT_FOUND')])('$code: the server\'s own answer, nothing was changed', async (failure) => {
    await expect(sendPasswordReset(() => Promise.reject(failure))).rejects.toBe(failure)
    expect(isResetUncertain(failure)).toBe(false)
  })
})
