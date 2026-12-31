/**
 * Addresses of other software (D329). Scanners ask every site for them; here they can't exist, so they
 * get a short 404 instead of the full "not found" page (server/middleware/05.foreign-paths.ts).
 */

/** Where our own routes can carry any text after the prefix: never matched. A new such prefix goes here (its test fails until then). */
const OURS = /^\/(?:api|c|cafes|docs|media|platform|table|_\w+|\.well-known)(?:\/|$)/

const FOREIGN = [
  // Scripts of other languages: `/index.php`, `/old/login.aspx`.
  /\.(?:php\d?|aspx?|jsp|cgi)(?:\/|$)/i,
  // WordPress: `/wp-login`, `/blog/wp-includes/…`.
  /\/wp-/i,
  // Hidden files and folders: `/.env`, `/.git/config`, `/app/.env.local`.
  /\/\.[a-z]/i,
]

/** Whether a request's address (its query is ignored) can only belong to other software. */
export function isForeignPath(address: string): boolean {
  const path = address.split(/[?#]/, 1)[0]!
  return !OURS.test(path) && FOREIGN.some(pattern => pattern.test(path))
}
