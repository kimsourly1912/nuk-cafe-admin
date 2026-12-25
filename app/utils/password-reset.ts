import { ApiError } from './api-error'

/** What to say when nobody knows whether someone's password was reset. */
export const RESET_UNCERTAIN_MESSAGE = 'The password may have been changed. Resetting it again gives a new one.'

/**
 * A reset whose answer never came, or that was refused because the account changed since it was
 * read (often by an earlier try whose answer was lost): the password may be a new one nobody saw.
 */
export function isResetUncertain(error: ApiError): boolean {
  return error.retryable || error.kind === 'unknown' || error.code === 'VERSION_CONFLICT'
}

/**
 * Sends a reset of someone's password once. The new password is shown once and can't be read again,
 * so an uncertain result says so and the person decides: a second reset is never sent by itself. The
 * caller reads the account again, so the next try carries its current version.
 */
export async function sendPasswordReset<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send()
  }
  catch (cause) {
    const error = ApiError.from(cause)
    if (!isResetUncertain(error)) throw error
    throw new ApiError(RESET_UNCERTAIN_MESSAGE, { kind: error.kind, status: error.status, code: error.code, requestId: error.requestId, detail: error.detail, cause: error })
  }
}
