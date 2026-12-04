import * as v from 'valibot'

/**
 * A browser error nobody caught (D149): `POST /api/client-errors`, written to Workers Logs only.
 * Codes and app areas are fixed to keep error text, URLs and record identifiers out of the report.
 */

export const CLIENT_ERROR_KINDS = ['vue', 'error', 'rejection'] as const
export const CLIENT_ERROR_CODES = ['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'OtherError', 'NonError'] as const
export const CLIENT_ERROR_AREAS = ['admin', 'counter', 'platform', 'shop', 'table', 'site'] as const

/** Nuxt 4 uses a UUID for deployed builds and the fixed dev and test values locally. */
export const clientErrorBuildSchema = v.union([v.picklist(['dev', 'test']), v.pipe(v.string(), v.uuid())], 'Expected a Nuxt build ID.')

export const clientErrorSchema = v.strictObject({
  kind: v.picklist(CLIENT_ERROR_KINDS, 'Unknown browser error source.'),
  code: v.picklist(CLIENT_ERROR_CODES, 'Unknown browser error code.'),
  area: v.picklist(CLIENT_ERROR_AREAS, 'Unknown app area.'),
  build: v.optional(clientErrorBuildSchema),
})

export type ClientErrorReport = v.InferOutput<typeof clientErrorSchema>
