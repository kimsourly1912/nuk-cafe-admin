import type { $Fetch, FetchOptions } from 'ofetch'
import { BRANCH_LOCKED, STAFF_LOCKED } from '#shared/contracts/plan-values'
import type { PlanNeed } from '#shared/contracts/plan-values'
import { API_ERROR_MESSAGES, ApiError } from './api-error'

export type ApiFetchOptions = Omit<FetchOptions<'json'>, 'retry' | 'baseURL'> & {
  /** A superseded read must not change auth state, even when it fails with 401. */
  isCurrent?: () => boolean
  /**
   * The answer is the same for every identity (public settings such as the sign-in providers): kept
   * across a session change instead of discarded. A sign-in page opened by a sign-out starts its
   * reads before the old identity is cleared (`leaveSignedOut`). Never for anything identity-bound.
   */
  anyIdentity?: boolean
}
export type ApiFetch = <T>(path: string, options?: ApiFetchOptions) => Promise<T>
export type ApiQueryRequest = Pick<ApiFetchOptions, 'anyIdentity'> & { signal: AbortSignal, isCurrent: () => boolean }

/** ofetch uses its own timeout only when there is no caller signal. Preserve both. */
export async function fetchWithApiOptions<T>(options: ApiFetchOptions | undefined, send: (options: FetchOptions<'json'>) => Promise<T>): Promise<T> {
  const { isCurrent: _isCurrent, anyIdentity: _anyIdentity, timeout = 30_000, signal, ...request } = options ?? {}
  const networkOptions = { ...request, retry: 0, timeout, signal }
  if (!signal || !timeout) return send(networkOptions)

  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason)
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException('The API request timed out.', 'TimeoutError')), timeout)
  try {
    return await send({ ...networkOptions, signal: controller.signal })
  }
  finally {
    signal.removeEventListener('abort', cancel)
    clearTimeout(timer)
  }
}

interface CreateApiFetchOptions {
  /** Base ofetch instance (`baseURL: '/api'`, timeout). */
  baseFetch: $Fetch
  /**
   * Called when a response says the session is gone (401) or no longer grants admin access
   * (403 NOT_ADMIN). `plugins/api.ts` ends the whole identity (`useSessionIdentity().change('logout')`)
   * when a workspace is signed in: idempotent. `error` says why (`SESSION_EXPIRED`: a workspace's
   * sign-in ran out, D243, D299).
   */
  onSessionLost: (error: ApiError) => void
  /**
   * Called when a response says the account must change its temporary password first
   * (403 PASSWORD_CHANGE_REQUIRED). `useAuth().requirePasswordChange()`.
   */
  onPasswordChangeRequired?: () => void
  /**
   * Identity generation: changes on login, logout, expiry and account change (`useAuth`).
   * A response to a request started in an older generation is discarded (silent `aborted` error),
   * so it can't show or change data in another user's session.
   */
  sessionGeneration?: () => number
  /**
   * Called when a dangerous change needs the password again (403 `CONFIRMATION_REQUIRED`, D246):
   * shows "Confirm it's you" and resolves `true` once confirmed, `false` when cancelled. Confirmed,
   * the same request is sent **once** more (same body, idempotency key and version); cancelled, it
   * fails silently (`aborted`), leaving the form as it was.
   */
  onConfirmationRequired?: () => Promise<boolean>
  /**
   * Called when the cafe's plan doesn't include what was asked (403 `PLAN_REQUIRED`, D328): opens the
   * plan window. The request still fails, silently (`isSilentError`): the window is the message.
   */
  onPlanRequired?: (need: PlanNeed) => void
  /**
   * Called when the person or the branch is over the cafe's plan (403 `STAFF_LOCKED`, `BRANCH_LOCKED`,
   * D328). The request still fails with the server's message.
   */
  onLocked?: (code: typeof STAFF_LOCKED | typeof BRANCH_LOCKED) => void
}

/** The server's code for "confirm your password first" (D246). */
export const CONFIRMATION_REQUIRED = 'CONFIRMATION_REQUIRED'

/**
 * Wraps ofetch for our API (docs/reference/api-client.md):
 * - every failure is thrown as `ApiError` (HTTP errors, network failures, timeouts);
 * - no hidden retries (`retry: 0`): a retried write could apply twice;
 * - Better Auth keeps the session cookie fresh itself, so there is no token refresh: a 401 means
 *   the session is over;
 * - responses from a previous identity are discarded.
 */
export function createApiFetch({ baseFetch, onSessionLost, onPasswordChangeRequired, sessionGeneration = () => 0, onConfirmationRequired, onPlanRequired, onLocked }: CreateApiFetchOptions): ApiFetch {
  async function send<T>(path: string, options: ApiFetchOptions | undefined, generation: number, mayAsk: boolean): Promise<T> {
    const stale = () => new ApiError(API_ERROR_MESSAGES.aborted, {
      kind: 'aborted',
      status: 0,
      detail: `Request to ${path} is no longer current.`,
    })
    const changed = () => !options?.anyIdentity && sessionGeneration() !== generation
    const obsolete = () => changed() || options?.signal?.aborted || options?.isCurrent?.() === false
    if (obsolete()) throw stale()
    let data: T
    try {
      data = await fetchWithApiOptions(options, networkOptions => baseFetch<T>(path, networkOptions))
    }
    catch (error) {
      if (obsolete()) throw stale()
      const apiError = ApiError.from(error)
      if (apiError.kind === 'unauthorized' || apiError.code === 'NOT_ADMIN') onSessionLost(apiError)
      else if (apiError.code === 'PASSWORD_CHANGE_REQUIRED') onPasswordChangeRequired?.()
      else if (apiError.plan) onPlanRequired?.(apiError.plan)
      else if (apiError.status === 403 && (apiError.code === STAFF_LOCKED || apiError.code === BRANCH_LOCKED)) onLocked?.(apiError.code)
      else if (apiError.code === CONFIRMATION_REQUIRED && mayAsk && onConfirmationRequired) {
        const confirmed = await onConfirmationRequired()
        if (sessionGeneration() !== generation || obsolete()) throw stale()
        if (!confirmed) {
          throw new ApiError(API_ERROR_MESSAGES.aborted, { kind: 'aborted', status: 0, detail: `${path}: the password wasn't confirmed, so nothing was sent again.` })
        }
        // Once: a second refusal is shown as it is, never another dialog.
        return send<T>(path, options, generation, false)
      }
      throw apiError
    }
    if (obsolete()) throw stale()
    return data
  }

  return function apiFetch<T>(path: string, options?: ApiFetchOptions): Promise<T> {
    return send<T>(path, options, sessionGeneration(), true)
  }
}
