/** Existing Nitro session gates, also used to describe authentication in OpenAPI. */
export const apiSessionRouteRules = {
  '/api/c/*/admin/**': { auth: 'user' },
  '/api/c/*/counter/**': { auth: 'user' },
  '/api/c/*/shop/**': { auth: 'user' },
  '/api/platform/**': { auth: 'user' },
  '/api/me/**': { auth: 'user' },
} as const

export function apiRouteNeedsSession(path: string) {
  const segments = path.split('/')
  return Object.keys(apiSessionRouteRules).some((rule) => {
    const prefix = rule.split('/').slice(0, -1)
    return segments.length >= prefix.length && prefix.every((part, index) => part === '*' || part === segments[index])
  })
}
