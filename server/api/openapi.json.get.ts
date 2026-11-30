/**
 * The API's OpenAPI document (docs/plans/api-contract.md). Development only until the owner decides
 * who may read it in production (the plan's "Outside apps" questions). Imported here so the
 * generator stays out of production builds.
 */
export default defineEventHandler(async (event) => {
  if (!import.meta.dev) throw apiError(404, 'NOT_FOUND', 'No such API endpoint.')
  const { apiDocument } = await import('#server/orpc/openapi')
  return apiDocument(getRequestURL(event).origin)
})
