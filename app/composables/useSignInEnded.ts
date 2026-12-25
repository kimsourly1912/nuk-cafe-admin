/**
 * Why a workspace sign-in page is on screen when a request ended the sign-in (D299): the server's
 * own sentence for 401 `SESSION_EXPIRED`. That is a workspace session past its limit (a day from
 * sign-in, D243, or 30 days kept, D286), or too many wrong passwords in Confirm it's you (D246).
 * Only workspace requests can answer it, and each then goes to its sign-in page. `plugins/api.ts`
 * reports it; `<SignInEndedAlert>` shows it and clears it when that page is left. Also says there
 * that a reset link changed the password. Holds a fixed sentence only, never account data.
 */
const ENDED = 'Your sign-in has ended. For security, sign in again to continue.'

export function useSignInEnded() {
  const message = useState<string | null>('session:sign-in-ended', () => null)

  function report(error: ApiError) {
    if (error.code !== 'SESSION_EXPIRED') return
    // A 401's `message` is the generic "session expired" line (`ApiError.fromResponse`); our
    // server's own sentence for this code (`identity.errors.ts`) is kept in `detail`.
    message.value = error.detail || ENDED
  }

  function passwordChanged() {
    message.value = 'Password changed. Sign in with your new password.'
  }

  function clear() {
    message.value = null
  }

  return { message: readonly(message), report, passwordChanged, clear }
}
