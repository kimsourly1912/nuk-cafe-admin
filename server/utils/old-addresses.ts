/**
 * A cafe page at the cafe's former address, moved to its current one (D142):
 * `/c/old/admin?x=1` → `/c/new/admin?x=1`. The rest of the path and the query stay. The addresses
 * from before cafe addresses (`/admin/…`, `/checkout`, D141) no longer redirect to a default cafe
 * (D221): production never had them.
 */
export function movedCafeTarget(path: string, slug: string): string {
  return path.replace(/^\/c\/[^/?#]+/, `/c/${slug}`)
}

/**
 * The same for the cafe's API: `/api/c/old/shop/orders` → `/api/c/new/shop/orders`. Answered with a
 * 307, so the browser sends the same method, body and headers (the idempotency key too) once more,
 * and every check runs at the current address (D319). The cafe's public profile too:
 * `/api/cafes/old` → `/api/cafes/new`.
 */
export function movedApiTarget(path: string, slug: string): string {
  if (path.startsWith('/api/cafes/')) return path.replace(/^\/api\/cafes\/[^/?#]+/, `/api/cafes/${slug}`)
  return `/api${movedCafeTarget(path.replace(/^\/api(?=\/)/, ''), slug)}`
}
