/** The platform's public Terms and Privacy pages. Linked from the home page, sign-up and a cafe's account menu. */
export const TERMS_PATH = '/terms'
export const PRIVACY_PATH = '/privacy'

/** The public setting `contact.email` when it is an email address, else nothing: never a broken link. */
export function contactEmailAddress(setting: unknown): string | null {
  return typeof setting === 'string' && /^[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(setting) ? setting : null
}
