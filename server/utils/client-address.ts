/**
 * The address a request's limits count (D321): `cf-connecting-ip`, which Cloudflare sets on every
 * request from outside, whatever the client sent. One IPv6 connection owns a whole /64, so its
 * addresses count as one, as Better Auth's own limits do.
 *
 * `undefined` for a missing or malformed value: such a request is never counted together with others.
 */
export function clientAddress(value: string | null | undefined): string | undefined {
  const address = value?.trim().toLowerCase()
  if (!address) return undefined
  const v4 = address.replace(/^::ffff:(?=\d+\.)/, '')
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(v4)) return v4.split('.').every(part => Number(part) <= 255) ? v4 : undefined

  const halves = address.split('::')
  if (halves.length > 2) return undefined
  const [head = [], tail = []] = halves.map(half => (half ? half.split(':') : []))
  const missing = 8 - head.length - tail.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined
  const groups = [...head, ...Array.from({ length: missing }, () => '0'), ...tail]
  if (!groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) return undefined
  return `${groups.slice(0, 4).map(group => Number.parseInt(group, 16).toString(16)).join(':')}::/64`
}
