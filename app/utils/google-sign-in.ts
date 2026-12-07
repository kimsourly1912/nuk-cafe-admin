export const googlePopupChannel = (attempt: string) => `account:google-popup:${attempt}`
/** Failures on Better Auth's default error address, which names no attempt. Never success. */
export const GOOGLE_POPUP_FAILURES = 'account:google-popup:failures'

const POPUP_WIDTH = 500
const POPUP_HEIGHT = 700

/** Centered on the browser window, which also keeps it on that window's monitor. */
export function googlePopupFeatures(opener: Pick<Window, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'>) {
  const left = Math.round(opener.screenX + (opener.outerWidth - POPUP_WIDTH) / 2)
  const top = Math.round(opener.screenY + (opener.outerHeight - POPUP_HEIGHT) / 2)
  return `popup,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top}`
}

/**
 * Why Google refused a known account, with what to do instead (D260, D299). The server sends each
 * code lowercase (before linking) or uppercase (a returning account); a ban may also come as Better
 * Auth's own `BANNED_USER`.
 */
const GOOGLE_SIGN_IN_ERRORS = {
  account_not_linked: 'Sign in with your email and password and verify your account email before using Google.',
  google_temporary_password: 'This account still has a temporary password. Sign in with your email and that password to choose a new one, then you can use Google.',
  google_two_factor_setup_required: 'Sign in with your email and password to set up two-step sign-in, then you can use Google.',
  google_account_disabled: 'This account is disabled. Contact the platform team if you think this is a mistake.',
  google_password_required: 'Use your email and password to sign in to this account.',
} as const
export type GoogleSignInErrorCode = keyof typeof GOOGLE_SIGN_IN_ERRORS

const isKnownCode = (code: string): code is GoogleSignInErrorCode => Object.hasOwn(GOOGLE_SIGN_IN_ERRORS, code)

/** Only known errors cross the channel; native hook codes may retain their uppercase spelling. */
export function googleSignInErrorCode(error: unknown): GoogleSignInErrorCode | undefined {
  if (typeof error !== 'string') return undefined
  if (error === 'BANNED_USER') return 'google_account_disabled'
  // Only all-lowercase or all-uppercase spellings: anything else is not one of our codes.
  if (error !== error.toLowerCase() && error !== error.toUpperCase()) return undefined
  const code = error.toLowerCase()
  return isKnownCode(code) ? code : undefined
}

/** Never render upstream OAuth error descriptions or arbitrary query values. */
export function googleSignInError(error: unknown): string {
  const code = googleSignInErrorCode(error)
  return code ? GOOGLE_SIGN_IN_ERRORS[code] : 'Google sign-in did not finish. Try again, or use your email and password.'
}

/** What the sign-in page needs to carry on when the browser refuses to close the callback window. */
export function googleCallbackFallback(query: Record<string, unknown>): Record<string, string> {
  if (query.error) return { error: googleSignInErrorCode(query.error) ?? 'google_failed' }
  if (query.googleTwoFactor === '1') return { googleTwoFactor: '1' }
  if (query.google === '1') return { google: '1' }
  return {}
}
