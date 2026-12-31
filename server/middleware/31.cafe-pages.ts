import { tenantBySlug } from '#server/features/identity'
import { currentSlugFor } from '#server/features/tenants'
import { CAFE_NOT_FOUND } from '#shared/contracts/cafe'
import { movedCafeTarget } from '#server/utils/old-addresses'
import { decodeSegment } from '#server/utils/path-segment'
import { pageOpensWhilePaused } from '#shared/contracts/paused-cafe'

/**
 * A cafe's pages (`/c/<slug>/…`, D141) answer only for a cafe that exists and isn't paused: an
 * unknown address is the "Cafe not found" page, a paused cafe the "Ordering is paused" page (D143),
 * except on the pages that finish or follow its existing orders (D323).
 * Checked on the page request itself, so a server-rendered menu never renders an empty shell for an
 * address that names no cafe. An address a cafe had before redirects to its current one (D142).
 * The API checks its own (`requireTenant`).
 */
export default defineEventHandler(async (event) => {
  const segment = /^\/c\/([^/?#]+)/.exec(event.path)?.[1]
  if (!segment) return
  const slug = decodeSegment(segment)
  const db = useDb()
  try {
    await tenantBySlug(db, slug, { allowPaused: pageOpensWhilePaused(event.path.replace(/[?#].*$/, '')) })
  }
  catch (error) {
    const notFound = isError(error) && error.statusCode === 404
    const moved = notFound ? await currentSlugFor(db, slug) : undefined
    // The error page tells "no cafe here" from a missing page by this code (D143); a paused cafe's
    // 403 already carries TENANT_SUSPENDED.
    if (!moved && notFound) throw createError({ statusCode: 404, statusMessage: 'Cafe not found', data: { code: CAFE_NOT_FOUND } })
    if (!moved) throw error
    // Temporary: the address could move again, or come back to this cafe.
    return sendRedirect(event, movedCafeTarget(event.path, moved), 302)
  }
})
