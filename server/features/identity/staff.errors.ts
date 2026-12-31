import { apiError, ErrorCodes, notFound, versionConflict } from '#server/utils/errors'

export const StaffErrorCodes = {
  STAFF_ALREADY_EXISTS: 'STAFF_ALREADY_EXISTS',
  OWN_ACCESS: 'OWN_ACCESS',
  LAST_ADMIN: 'LAST_ADMIN',
  STAFF_ELSEWHERE: 'STAFF_ELSEWHERE',
  STAFF_OWN_PASSWORD: 'STAFF_OWN_PASSWORD',
  STAFF_EMAIL_CONFIRMED: 'STAFF_EMAIL_CONFIRMED',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
} as const

export const staffNotFound = () => notFound('This staff member')

export const staffChanged = () => versionConflict('This staff member')

export const staffAlreadyExists = () =>
  apiError(409, StaffErrorCodes.STAFF_ALREADY_EXISTS, 'This person already has staff access. Edit them instead.', {
    fieldErrors: { email: ['Already a staff member'] },
  })

const OWN_ACCESS_MESSAGES = {
  'disable': 'You can\'t disable your own access. Ask another admin.',
  'remove admin': 'You can\'t remove your own admin role. Ask another admin.',
  'reset password': 'You can\'t reset your own password here. Use Change password in your account menu.',
} as const

export const ownAccess = (what: keyof typeof OWN_ACCESS_MESSAGES) => apiError(409, StaffErrorCodes.OWN_ACCESS, OWN_ACCESS_MESSAGES[what])

export const lastAdmin = () =>
  apiError(409, StaffErrorCodes.LAST_ADMIN, 'The cafe needs at least one admin. Make someone else an admin first.')

/** A password reset for someone who also works at another cafe (D134): the password opens every one. */
export const staffElsewhere = () =>
  apiError(409, StaffErrorCodes.STAFF_ELSEWHERE, 'This person also has access to another cafe, so you can\'t reset their password here. They can reset it from the sign-in page.')

/** A password reset for an account this cafe didn't create, or has no record of creating (D316). */
export const staffOwnPassword = () =>
  apiError(409, StaffErrorCodes.STAFF_OWN_PASSWORD, 'This account wasn\'t created by your cafe, so only this person can reset its password. Ask them to use “Forgot password?” on the customer sign-in page.')

/** A password reset for someone who confirmed their email: they reset it themselves (D332). */
export const staffEmailConfirmed = () =>
  apiError(409, StaffErrorCodes.STAFF_EMAIL_CONFIRMED, 'This person has confirmed their email, so only they can reset their password. Ask them to use “Forgot password?” on the customer sign-in page.')

/** An existing account gets access only once its email is confirmed (D316). */
export const staffEmailNotConfirmed = () =>
  apiError(409, StaffErrorCodes.EMAIL_NOT_VERIFIED, 'This person already has an account, but hasn\'t confirmed its email. They must confirm their email first: “Forgot password?” on the customer sign-in page does it.', {
    fieldErrors: { email: ['They must confirm their email first'] },
  })

/** Memberships naming a branch that doesn't exist or is archived. */
export const unknownBranches = (indexes: number[]) => apiError(400, ErrorCodes.VALIDATION_FAILED, 'Some branches can\'t be used.', {
  fieldErrors: Object.fromEntries(indexes.map(i => [`memberships.${i}.branchId`, ['This branch doesn\'t exist or is archived']])),
})
