import type { AnyContractProcedure } from '@orpc/contract'
import { apiContract } from '#shared/contracts/api'
import { PAUSED_CAFE_PROCEDURES } from '#shared/contracts/paused-cafe'

const keyOf = (route: { method?: string, path?: string }) => `${route.method} ${route.path}`

const openRoutes = new Set(PAUSED_CAFE_PROCEDURES.map((name) => {
  const procedure = name.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], apiContract)
  return keyOf((procedure as AnyContractProcedure)['~orpc'].route)
}))

/** Whether this procedure of the API contract answers for a paused cafe (D320). */
export function worksWhilePaused(route: { method?: string, path?: string }): boolean {
  return openRoutes.has(keyOf(route))
}
