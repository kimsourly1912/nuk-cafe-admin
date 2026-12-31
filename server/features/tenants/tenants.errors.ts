import { apiError, ErrorCodes, notFound, versionConflict } from '#server/utils/errors'

export const TenantErrorCodes = {
  /** The address is a cafe's, now or before (old addresses keep redirecting to their cafe). */
  SLUG_TAKEN: 'SLUG_TAKEN',
  /** The new owner's email already has an account: choose it under "Use existing account" (D185). */
  ACCOUNT_EXISTS: 'ACCOUNT_EXISTS',
  /** The account already owns this cafe (P2, D189). */
  ALREADY_OWNER: 'ALREADY_OWNER',
  /** The change would leave the cafe without an owner who can sign in (P2, D189). */
  LAST_OWNER: 'LAST_OWNER',
  /** A super admin's own ownership: changed by another super admin, never by oneself (P2, D189). */
  OWN_ACCOUNT: 'OWN_ACCOUNT',
  /** The account has a request waiting already: one at a time (D288). */
  CAFE_REQUEST_OPEN: 'CAFE_REQUEST_OPEN',
  /** The account sent the day's most new requests: resets at midnight in Phnom Penh (D325). */
  DAILY_LIMIT_REACHED: 'DAILY_LIMIT_REACHED',
  /** This account can't ask for a cafe: a guest, or a super admin (who uses New cafe) (D288). */
  CAFE_REQUEST_NOT_ALLOWED: 'CAFE_REQUEST_NOT_ALLOWED',
  /** Asking for a cafe needs a verified email (D288), and so does an existing account becoming an owner (D316). */
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
} as const

export const tenantNotFound = () => notFound('The cafe')

export const tenantChanged = () => versionConflict('This cafe')

export const slugTaken = () =>
  apiError(409, TenantErrorCodes.SLUG_TAKEN, 'This web address is taken. Choose another one.', {
    fieldErrors: { slug: ['Already used by a cafe, now or before'] },
  })

export const sameSlug = () =>
  apiError(409, ErrorCodes.INVALID_STATE, 'This is already the cafe\'s web address.', {
    fieldErrors: { slug: ['This is the current address'] },
  })

export const alreadySuspended = () => apiError(409, ErrorCodes.INVALID_STATE, 'This cafe is already paused.')

export const notSuspended = () => apiError(409, ErrorCodes.INVALID_STATE, 'This cafe isn\'t paused.')

/** The chosen owner's account changed while the cafe was being saved (any other change to it). */
export const ownerAccountChanged = () =>
  apiError(409, ErrorCodes.VERSION_CONFLICT, 'The owner\'s account changed while the cafe was being created. Nothing was saved: try again.')

/** "Use existing account" names an account that can't own a cafe: unknown, a guest or disabled. */
export const accountNotEligible = () =>
  apiError(422, ErrorCodes.VALIDATION_FAILED, 'Choose an account that can own a cafe.', {
    fieldErrors: { 'owner.userId': ['This account can\'t be chosen'] },
  })

/** "Create new account" with an email that has an account already (also one made while saving): it is chosen under "Use existing account" instead (D185). */
export const accountExists = () =>
  apiError(409, TenantErrorCodes.ACCOUNT_EXISTS, 'This email already has an account. Choose Use existing account to make them the owner.', {
    fieldErrors: { 'owner.email': ['This email already has an account: choose Use existing account'] },
  })

/** An existing account becomes an owner only once its email is confirmed (D316); `field` is where it was named. */
export const ownerEmailNotConfirmed = (field: 'owner.userId' | 'owner.email') =>
  apiError(409, TenantErrorCodes.EMAIL_NOT_VERIFIED, 'This person already has an account, but hasn\'t confirmed its email. They must confirm their email first: “Forgot password?” on the customer sign-in page does it.', {
    fieldErrors: { [field]: ['They must confirm their email first'] },
  })

/** The email's account can't own a cafe (a guest or disabled account), so there is nothing to choose instead. */
export const emailUnavailable = () =>
  apiError(422, ErrorCodes.VALIDATION_FAILED, 'This email belongs to an account that can\'t own a cafe. Use another email.', {
    fieldErrors: { 'owner.email': ['This email belongs to an account that can\'t own a cafe'] },
  })

// --- Ownership and notes (step P2, D189) ---

export const ownerNotFound = () => notFound('This owner')

export const alreadyOwner = () =>
  apiError(409, TenantErrorCodes.ALREADY_OWNER, 'This account already owns the cafe.', {
    fieldErrors: { 'owner.userId': ['Already an owner of this cafe'] },
  })

export const lastOwner = () =>
  apiError(409, TenantErrorCodes.LAST_OWNER, 'The cafe needs at least one owner who can sign in. Add another owner first, or transfer the ownership.')

export const ownOwnership = () =>
  apiError(409, TenantErrorCodes.OWN_ACCOUNT, 'You can\'t change your own ownership of a cafe. Ask another super admin.', {
    fieldErrors: { 'owner.userId': ['This is your own account'] },
  })

/** An account in the change was changed meanwhile (its access, its ban, its name). */
export const ownershipChanged = () =>
  apiError(409, ErrorCodes.VERSION_CONFLICT, 'An account changed while the owners were being saved. Nothing was saved: reload and try again.')

export const notesChanged = () => versionConflict('These notes')

// --- Cafe requests (D288) ---

export const cafeRequestNotFound = () => notFound('The request')

export const cafeRequestSignedOut = () => apiError(401, ErrorCodes.UNAUTHENTICATED, 'Sign in to continue.')

export const cafeRequestChanged = () => versionConflict('This request')

export const cafeRequestOpen = () =>
  apiError(409, TenantErrorCodes.CAFE_REQUEST_OPEN, 'You already have a request waiting. Withdraw it first to ask again.')

/** No `Retry-After`: it resets at midnight in Phnom Penh. */
export const cafeRequestDailyLimit = () =>
  apiError(429, TenantErrorCodes.DAILY_LIMIT_REACHED, 'You\'ve sent the most cafe requests for one day. You can ask again tomorrow.')

export const cafeRequestNotAllowed = () =>
  apiError(403, TenantErrorCodes.CAFE_REQUEST_NOT_ALLOWED, 'This account can\'t ask for a cafe.')

export const cafeRequestEmailNotVerified = () =>
  apiError(403, TenantErrorCodes.EMAIL_NOT_VERIFIED, 'Confirm your email address first, then ask for a cafe.')

export const cafeRequestDecided = () =>
  apiError(409, ErrorCodes.INVALID_STATE, 'This request isn\'t waiting any more. Reload it to see what happened.')

/** A super admin never decides their own request (D288). */
export const ownCafeRequest = () =>
  apiError(409, TenantErrorCodes.OWN_ACCOUNT, 'You can\'t decide your own request. Ask another super admin.')

export const cafeRequestUnknownTimezone = () =>
  apiError(422, ErrorCodes.VALIDATION_FAILED, 'Choose a time zone from the list.', {
    fieldErrors: { timezone: ['Unknown time zone'] },
  })
