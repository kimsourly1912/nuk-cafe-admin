import { describe, expect, it } from 'vitest'
import { googleSignInError, googleSignInErrorCode } from '~/utils/google-sign-in'

describe('Google callback error boundary', () => {
  it.each(['google_password_required', 'GOOGLE_PASSWORD_REQUIRED'])('asks for the password for %s', (code) => {
    expect(googleSignInErrorCode(code)).toBe('google_password_required')
    expect(googleSignInError(code)).toBe('Use your email and password to sign in to this account.')
  })

  // D299: each protected state says what to do instead, in either spelling the server sends.
  it.each([
    ['google_temporary_password', 'GOOGLE_TEMPORARY_PASSWORD', 'This account still has a temporary password. Sign in with your email and that password to choose a new one, then you can use Google.'],
    ['google_two_factor_setup_required', 'GOOGLE_TWO_FACTOR_SETUP_REQUIRED', 'Sign in with your email and password to set up two-step sign-in, then you can use Google.'],
    ['google_account_disabled', 'GOOGLE_ACCOUNT_DISABLED', 'This account is disabled. Contact the platform team if you think this is a mistake.'],
  ])('explains %s', (code, upper, message) => {
    expect(googleSignInErrorCode(code)).toBe(code)
    expect(googleSignInErrorCode(upper)).toBe(code)
    expect(googleSignInError(code)).toBe(message)
    expect(googleSignInError(upper)).toBe(message)
  })

  it('treats Better Auth\'s own ban refusal as a disabled account', () => {
    expect(googleSignInErrorCode('BANNED_USER')).toBe('google_account_disabled')
  })

  it('keeps the verified-email conflict instruction', () => {
    expect(googleSignInErrorCode('account_not_linked')).toBe('account_not_linked')
    expect(googleSignInError('account_not_linked')).toContain('verify your account email')
  })

  it.each([undefined, null, ['GOOGLE_PASSWORD_REQUIRED'], {}, 'DO_NOT_RENDER_PROVIDER_TEXT', 'access_denied', 'Google_Temporary_Password', 'constructor', 'toString', '__proto__'])('discards unknown or malformed callback values: %j', (code) => {
    expect(googleSignInErrorCode(code)).toBeUndefined()
    expect(googleSignInError(code)).toBe('Google sign-in did not finish. Try again, or use your email and password.')
  })
})
