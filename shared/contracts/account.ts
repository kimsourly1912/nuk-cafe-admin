import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam } from './common'
import { PASSWORD_MAX, passwordRangePrefixSchema, passwordRangeSchema } from './identity'

/** `GET /api/account/providers`: current configured providers, never credentials. */
export const accountProvidersSchema = v.object({ google: v.boolean() })
export type AccountProviders = v.InferOutput<typeof accountProvidersSchema>

/** A staff workspace the account may open: the admin app (D52) or the counter (D102). */
export const WORKSPACES = ['admin', 'counter'] as const
export type Workspace = typeof WORKSPACES[number]

/**
 * `GET /api/shop/me` for an account: its own details, for the customer site's header and account
 * pages (step 5.2, D97). Ordering doesn't wait for the email to be verified (D156).
 */
export type CustomerAccount = v.InferOutput<typeof customerAccountSchema>

/**
 * A guest (D156): signed in by Place order, with no email, password or member code. Their orders are
 * theirs on this device; signing in or creating an account asks whether to add them to it (D317).
 */
export type GuestCustomer = v.InferOutput<typeof guestCustomerSchema>

/** `GET /api/shop/me`: an account, or a guest. */
export type ShopMe = v.InferOutput<typeof shopMeSchema>

/**
 * `POST /api/me/delete-account` (D237): the signed-in account deletes itself, in every cafe, after
 * its password. Its orders stay with the cafes, without its name. Answers 204 and signs out.
 */
export const deleteAccountSchema = v.strictObject({
  password: v.pipe(v.string(), v.minLength(1, 'Enter your password'), v.maxLength(PASSWORD_MAX, `At most ${PASSWORD_MAX} characters`)),
})
export type DeleteAccountInput = v.InferOutput<typeof deleteAccountSchema>

/** `POST /api/me/guest-orders` (D317): whether this browser's guest orders join the signed-in account. */
export const answerGuestOrdersSchema = v.strictObject({ add: v.boolean() })
export type AnswerGuestOrdersInput = v.InferOutput<typeof answerGuestOrdersSchema>
export const guestOrdersAnsweredSchema = v.object({ added: v.number() })
export type GuestOrdersAnswered = v.InferOutput<typeof guestOrdersAnsweredSchema>

/**
 * `POST /api/me/confirm` (D246): the signed-in account's password, so this session may make a
 * dangerous change (payment settings, admin access, owners) for `CONFIRMATION_MS`.
 */
export const confirmIdentitySchema = v.strictObject({
  password: v.pipe(v.string(), v.minLength(1, 'Enter your password'), v.maxLength(PASSWORD_MAX, `At most ${PASSWORD_MAX} characters`)),
})
export type ConfirmIdentityInput = v.InferOutput<typeof confirmIdentitySchema>

/** How long a confirmation lasts: dangerous changes within it don't ask again (D246). */
export const CONFIRMATION_MS = 15 * 60_000

/** `POST /api/me/confirm`: until when this session's confirmation lasts. */
export const identityConfirmedSchema = v.object({ confirmedUntil: v.string() })
export type IdentityConfirmed = v.InferOutput<typeof identityConfirmedSchema>

/** `POST /api/me/keep-signed-in` (D286): until when this session lasts in the workspaces. */
export const sessionKeptSchema = v.object({ keptUntil: v.string() })
export type SessionKept = v.InferOutput<typeof sessionKeptSchema>

/**
 * `GET /api/me/sessions` (D243): where the signed-in account is signed in, newest first, for Your
 * devices on the account security page. No tokens: signing the others out is Better Auth's
 * `/revoke-other-sessions`.
 */
export const accountSessionSchema = v.object({
  id: v.string(),
  /** From the browser's user agent: "Chrome on Android", "Safari on iPhone"; "Unknown device". */
  device: v.string(),
  /** When this sign-in happened. */
  signedInAt: v.string(),
  /** This browser's own session. */
  current: v.boolean(),
})
export type AccountSession = v.InferOutput<typeof accountSessionSchema>

/**
 * The account's own endpoints (docs/plans/api-contract.md): platform routes, named after no cafe.
 * `providers` and `passwordRange` answer anyone (sign-up has no session); the rest need one.
 */
export const accountContract = {
  providers: oc
    .route({ method: 'GET', path: '/account/providers', tags: ['Account'], summary: 'The sign-in providers configured now' })
    .output(accountProvidersSchema),
  passwordRange: oc
    .route({ method: 'GET', path: '/password-ranges/{prefix}', tags: ['Account'], summary: 'Leaked-password hashes for a SHA-1 prefix', description: 'Five hexadecimal characters of a SHA-1; the browser compares the rest (D210).' })
    .input(v.object({ prefix: passwordRangePrefixSchema }))
    .output(passwordRangeSchema),
  sessions: oc
    .route({ method: 'GET', path: '/me/sessions', tags: ['Account'], summary: 'Where the account is signed in' })
    .output(v.array(accountSessionSchema)),
  confirm: oc
    .route({ method: 'POST', path: '/me/confirm', tags: ['Account'], summary: 'Confirm this session with the password', description: 'Dangerous changes in the next 15 minutes don\'t ask again (D246).' })
    .input(confirmIdentitySchema)
    .output(identityConfirmedSchema),
  keepSignedIn: oc
    .route({ method: 'POST', path: '/me/keep-signed-in', tags: ['Account'], summary: 'Keep an owner signed in for 30 days (D286)' })
    .output(sessionKeptSchema),
  answerGuestOrders: oc
    .route({ method: 'POST', path: '/me/guest-orders', tags: ['Account'], summary: 'Add this browser\'s guest orders to the signed-in account, or not', description: 'The guest is the one whose session this browser held; no id is sent. Either answer ends that guest\'s session (D317).' })
    .input(answerGuestOrdersSchema)
    .output(guestOrdersAnsweredSchema),
  deleteAccount: oc
    .route({ method: 'POST', path: '/me/delete-account', tags: ['Account'], summary: 'Delete the signed-in account', description: '204: the session is gone (D237).', successStatus: 204 })
    .input(deleteAccountSchema)
    .output(v.undefined()),
}

/**
 * `GET /api/shop/me` for an account: its own details, for the customer site's header and account
 * pages (step 5.2, D97). Ordering doesn't wait for the email to be verified (D156).
 */
export const customerAccountSchema = v.object({
  guest: v.literal(false),
  name: v.string(),
  email: v.string(),
  emailVerified: v.boolean(),
  /** Shown to staff at the counter (`XXXX-XXXX`). */
  memberCode: v.string(),
  phone: v.nullable(v.string()),
  marketingOptIn: v.boolean(),
  createdAt: v.string(),
  /** Links for the account menu, decided on the server; each workspace still checks access itself. */
  workspaces: v.array(v.picklist(WORKSPACES)),
  /** False: signs in with Google only, so it sets a password before deleting itself (D317). */
  hasPassword: v.boolean(),
  /**
   * Orders this browser placed as a guest before signing in here, waiting for the person to say
   * whether they join the account (D317). `0`: a guest was here with no saved order. `null`: nothing to ask.
   */
  guestOrders: v.nullable(v.number()),
})

/**
 * A guest (D156): signed in by Place order, with no email, password or member code. Their orders are
 * theirs on this device; signing in or creating an account asks whether to add them to it (D317).
 */
export const guestCustomerSchema = v.object({
  guest: v.literal(true),
  /** The name they gave for the counter ("Guest" until their first order). */
  name: v.string(),
})

/** `GET /api/shop/me`: an account, or a guest. */
export const shopMeSchema = v.variant('guest', [customerAccountSchema, guestCustomerSchema])

/** The customer site's own session check (`GET /c/{slug}/shop/me`, D97, D156). */
export const shopMeContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/shop/me', tags: ['Shop: account'], summary: 'The signed-in customer, or a guest' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(shopMeSchema),
}
