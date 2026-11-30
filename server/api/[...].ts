import { handleApiRequest } from '#server/orpc/handler'

/**
 * Every `/api/**` path no file route claims. First the API contract's procedures
 * (docs/plans/api-contract.md); then 404 in the API's error format instead of falling through to the
 * app's HTML page. More specific routes (Better Auth's `/api/auth/**`, feature routes) win.
 */
export default defineEventHandler(async (event) => {
  const response = await handleApiRequest(event)
  if (response) return response
  throw apiError(404, 'NOT_FOUND', 'No such API endpoint.')
})
