import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import { ApiError } from '~/utils/api-error'
import { signInSchema, signUpSchema } from '../schemas/account-form'
import { accountBackLabel, accountFormError, accountHome, accountLink, accountRedirectTarget, afterResetLink, initialsOf, isDeadLink, passwordPageLink, passwordSignInLink, TemporaryPasswordError } from '../utils/account'

describe('accountRedirectTarget (D141)', () => {
  const HOME = '/c/nuk'

  it('returns to a page of a cafe\'s customer site or a table\'s QR link, query and hash kept', () => {
    expect(accountRedirectTarget('/c/nuk/checkout?x=1#top', HOME)).toBe('/c/nuk/checkout?x=1#top')
    expect(accountRedirectTarget('/c/brown-bean', HOME)).toBe('/c/brown-bean')
    expect(accountRedirectTarget('/table/abc', HOME)).toBe('/table/abc')
    expect(accountRedirectTarget('/', HOME)).toBe(HOME)
  })

  it('never leaves the site: other hosts, backslashes, non-paths', () => {
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'evil', '', undefined, ['/'], 42]) {
      expect(accountRedirectTarget(bad, HOME)).toBe(HOME)
    }
  })

  it('never goes to a cafe\'s workspace or back to a sign-in or password page', () => {
    for (const bad of ['/c/nuk/admin', '/c/nuk/admin/products', '/c/other/counter/b1', '/sign-in', '/sign-up?redirect=/x', '/reset-password', '/google-callback?google=1']) {
      expect(accountRedirectTarget(bad, HOME)).toBe(HOME)
    }
    expect(accountRedirectTarget('/c/nuk/administrator', HOME)).toBe('/c/nuk/administrator')
    expect(accountRedirectTarget('/verify-email', HOME)).toBe('/verify-email')
  })
})

describe('accountLink', () => {
  it('carries the page to come back to, the cafe\'s menu too', () => {
    expect(accountLink('/sign-in', '/table/abc')).toEqual({ path: '/sign-in', query: { redirect: '/table/abc' } })
    expect(accountLink('/sign-in', '/c/brown-bean')).toEqual({ path: '/sign-in', query: { redirect: '/c/brown-bean' } })
    expect(accountLink('/sign-in', '/')).toBe('/sign-in')
    expect(accountLink('/sign-up', '//evil.example')).toBe('/sign-up')
  })
})

describe('the password pages\' way back', () => {
  it.each(['/c/nuk/admin/login', '/c/nuk/counter/sign-in', '/c/nuk/admin/login?redirect=/c/nuk/admin/orders'])('%s: the workspace\'s own sign-in', (from) => {
    expect(passwordPageLink('/reset-password', from)).toEqual({ path: '/reset-password', query: { redirect: from } })
    expect(passwordSignInLink(from)).toBe(from)
    expect(afterResetLink(from)).toBe(from)
    // The customer's sign-in never goes on to a workspace.
    expect(accountRedirectTarget(from, '/c/nuk')).toBe('/c/nuk')
  })

  it.each(['//evil.example/c/nuk/admin/login', 'https://evil.example/c/nuk/admin/login', '/\\evil.example', '/c/nuk/admin', '/c/nuk/admin/login/../orders', '/platform/sign-in', ['/c/nuk/admin/login'], undefined])('%s: no other address, the customer\'s sign-in', (from) => {
    const target = passwordSignInLink(from)
    expect(typeof target === 'string' ? target : target.path).toBe('/sign-in')
    expect(passwordPageLink('/reset-password', '/c/nuk/checkout')).toEqual({ path: '/reset-password', query: { redirect: '/c/nuk/checkout' } })
    expect(afterResetLink(from)).toMatchObject({ path: '/sign-in', query: { reset: '1' } })
  })
})

describe('accountHome (D141)', () => {
  it('is the menu of the cafe to come back to, else the platform\'s page, never a guessed cafe (D221)', () => {
    expect(accountHome('/c/brown-bean/checkout')).toBe('/c/brown-bean')
    expect(accountHome('/table/abc')).toBe('/')
    expect(accountHome(undefined)).toBe('/')
    expect(accountHome(['/c/nuk'])).toBe('/')
  })
})

describe('accountBackLabel (D221)', () => {
  it('names the platform\'s page as home and anything else as the menu', () => {
    expect(accountBackLabel('/')).toBe('Back to home')
    expect(accountBackLabel('/c/nuk')).toBe('Back to the menu')
    expect(accountBackLabel('/c/nuk/checkout?x=1')).toBe('Back to the menu')
    expect(accountBackLabel(accountHome(undefined))).toBe('Back to home')
  })
})

describe('initialsOf', () => {
  it('first and last word, one word, or the email', () => {
    expect(initialsOf('Sokha Chan', 's@x.io')).toBe('SC')
    expect(initialsOf('  sokha   de la chan ', 's@x.io')).toBe('SC')
    expect(initialsOf('Sokha', 's@x.io')).toBe('S')
    expect(initialsOf('', 'kim@x.io')).toBe('K')
  })
})

const betterAuthError = (status: number, code: string) => ApiError.fromResponse(status, { code, message: `server says ${code}` })

describe('accountFormError', () => {
  it('a wrong email or password is one message, on neither field', () => {
    expect(accountFormError(betterAuthError(401, 'INVALID_EMAIL_OR_PASSWORD'))).toEqual({ message: 'Wrong email or password.' })
  })

  it('puts field problems on their field', () => {
    expect(accountFormError(betterAuthError(422, 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL')).field).toBe('email')
    expect(accountFormError(betterAuthError(400, 'PASSWORD_COMPROMISED'))).toEqual({ field: 'password', message: 'This password is too common. Choose another one.' })
    expect(accountFormError(betterAuthError(400, 'PASSWORD_TOO_SHORT')).field).toBe('password')
    expect(accountFormError(betterAuthError(400, 'PASSWORD_UNCHANGED'))).toEqual({ field: 'password', message: 'Choose a password different from the current one' })
  })

  it('a temporary password says where to change it, above the fields', () => {
    expect(accountFormError(betterAuthError(403, 'PASSWORD_CHANGE_REQUIRED'))).toEqual({
      message: 'This account still has a temporary password. Choose a new one in the cafe\'s admin or counter, then sign in here.',
    })
    // Kept signed in with a place to change it (Q3, D241): the message names it.
    expect(accountFormError(new TemporaryPasswordError({ path: '/c/nuk/counter/change-password', name: 'NUK Cafe\'s counter' }))).toEqual({
      message: 'This account still has a temporary password. Choose a new one in NUK Cafe\'s counter, then sign in here.',
    })
  })

  it('too many tries, and anything else as the server or the kind words it', () => {
    expect(accountFormError(ApiError.fromResponse(429, {}))).toEqual({ message: 'Too many tries. Try again in a few minutes.' })
    expect(accountFormError(ApiError.fromResponse(500, {})).field).toBeUndefined()
  })
})

describe('isDeadLink', () => {
  it('expired or invalid tokens, from a redirect or an answer', () => {
    expect(isDeadLink('TOKEN_EXPIRED')).toBe(true)
    expect(isDeadLink('INVALID_TOKEN')).toBe(true)
    expect(isDeadLink(betterAuthError(400, 'INVALID_TOKEN'))).toBe(true)
    expect(isDeadLink(betterAuthError(400, 'PASSWORD_TOO_SHORT'))).toBe(false)
  })
})

const messages = (schema: v.GenericSchema, value: unknown) => {
  const result = v.safeParse(schema, value)
  return result.success ? [] : result.issues.map(issue => `${v.getDotPath(issue)}: ${issue.message}`)
}

describe('account forms', () => {
  it('sign in: a valid email and any password', () => {
    expect(messages(signInSchema, { email: ' sokha@example.com ', password: 'x' })).toEqual([])
    expect(messages(signInSchema, { email: 'sokha@', password: '' })).toEqual(['email: Enter a valid email address', 'password: Password is required'])
  })

  it('sign up: a name, and 8 to 128 characters of password', () => {
    expect(messages(signUpSchema, { name: 'Sokha', email: 'sokha@example.com', password: '12345678' })).toEqual([])
    expect(messages(signUpSchema, { name: '  ', email: 'sokha@example.com', password: '1234567' })).toEqual(['name: Name is required', 'password: At least 8 characters'])
    expect(messages(signUpSchema, { name: ' \u200B\uFEFF', email: 'sokha@example.com', password: '12345678' })).toEqual(['name: Name is required'])
    expect(messages(signUpSchema, { name: 'S', email: 'sokha@example.com', password: 'x'.repeat(129) })).toEqual(['password: At most 128 characters'])
  })
})
