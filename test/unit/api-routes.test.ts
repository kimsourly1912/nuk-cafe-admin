import { isContractProcedure } from '@orpc/contract'
import { expect, it } from 'vitest'
import type { ApiRoute, ApiRoutes } from 'virtual:api-routes'
import routes from 'virtual:api-routes'
import { apiContract } from '#shared/contracts/api'

// The browser's list of endpoints (modules/api-routes.ts, D309) is the contract, minus its schemas.

/** Every endpoint of the contract, by its name (`admin.cafe.get`). */
function fromContract(node: unknown, name: string[] = []): [string, object][] {
  if (isContractProcedure(node)) {
    const { route, meta } = node['~orpc']
    return [[name.join('.'), { method: route.method, path: route.path, idempotent: meta.requiresIdempotencyKey === true }]]
  }
  return Object.entries(node as object).flatMap(([key, value]) => fromContract(value, [...name, key]))
}

function fromList(node: ApiRoute | ApiRoutes, name: string[] = []): [string, object][] {
  if (Array.isArray(node)) {
    const [method, path, key] = node
    return [[name.join('.'), { method, path, idempotent: key === 1 }]]
  }
  return Object.entries(node).flatMap(([key, value]) => fromList(value, [...name, key]))
}

it('has every endpoint of apiContract with its name, method, path and idempotency flag', () => {
  const contract = Object.fromEntries(fromContract(apiContract))
  expect(Object.keys(contract).length).toBeGreaterThan(200)
  expect(Object.values(contract)).toContainEqual(expect.objectContaining({ idempotent: true }))
  expect(Object.fromEntries(fromList(routes))).toEqual(contract)
})
