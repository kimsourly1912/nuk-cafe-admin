import type { AnySchema, ContractProcedure, ErrorMap, InferSchemaInput, InferSchemaOutput, Meta } from '@orpc/contract'
import type { ApiRoute, ApiRoutes } from 'virtual:api-routes'
import routes from 'virtual:api-routes'
// Types only: the contract's schemas must not reach the browser (D309).
import type { apiContract, CAFE_SURFACES } from '#shared/contracts/api'
import type { ApiFetchOptions } from './api-fetch'
import { apiFetch } from './api'
import { contractRequest } from './contract-request'

/**
 * A procedure's input as the app passes it. On a cafe's surfaces (`CAFE_SURFACES`, paths
 * `/c/{slug}/…`) the cafe is left out: the client fills it from the page's address. Elsewhere a
 * `slug` is a real field (a new cafe's address) and stays.
 */
type ClientInput<T, TInCafe extends boolean> = TInCafe extends true ? Omit<Flat<T>, 'slug'> : Flat<T>

/**
 * A delete's `{ params, query }` input (`deleteAtVersion`, `inputStructure: 'detailed'`) passed
 * flat, like every other input: `contractRequest` fills the path and sends the rest as the query.
 */
type Flat<T> = T extends { params: infer P, query: infer Q } ? ([keyof T] extends ['params' | 'query'] ? P & Q : T) : T

/**
 * A text file (`textFileDownload`, a detailed output `{ headers, body: Blob }`) arrives as its
 * text: `apiFetch` reads a `text/*` answer as text, and a refusal as our usual error body.
 */
type ClientOutput<T> = T extends { headers: object, body: Blob } ? string : T

/** No input at all (`undefined`), or only optional fields: the argument may be left out. */
type ProcedureCall<TInput, TOutput> = undefined extends TInput
  ? (input?: TInput, options?: ApiFetchOptions) => Promise<TOutput>
  : object extends TInput
    ? (input?: TInput, options?: ApiFetchOptions) => Promise<TOutput>
    : (input: TInput, options?: ApiFetchOptions) => Promise<TOutput>

type IdempotentOptions = ApiFetchOptions & { idempotencyKey: string }

type ClientOf<T, TInCafe extends boolean> = T extends ContractProcedure<infer TIn extends AnySchema, infer TOut extends AnySchema, infer _TErrors extends ErrorMap, infer TMeta extends Meta>
  ? TMeta extends { requiresIdempotencyKey: true }
    ? (input: ClientInput<InferSchemaInput<TIn>, TInCafe>, options: IdempotentOptions) => Promise<ClientOutput<InferSchemaOutput<TOut>>>
    : ProcedureCall<ClientInput<InferSchemaInput<TIn>, TInCafe>, ClientOutput<InferSchemaOutput<TOut>>>
  : { [K in keyof T]: ClientOf<T[K], TInCafe> }

export type ApiClient<T> = { [K in keyof T]: ClientOf<T[K], K extends typeof CAFE_SURFACES[number] ? true : false> }

function clientOf(node: ApiRoute | ApiRoutes): unknown {
  if (Array.isArray(node)) {
    const [method, template, requiresIdempotencyKey] = node
    return (input?: Record<string, unknown>, options?: ApiFetchOptions & { idempotencyKey?: string }) => {
      const { path, ...request } = contractRequest({ method, path: template }, input)
      const { idempotencyKey, ...transport } = options ?? {}
      if (requiresIdempotencyKey && idempotencyKey !== undefined) {
        const headers = new Headers(transport.headers)
        headers.set('Idempotency-Key', idempotencyKey)
        transport.headers = headers
      }
      return apiFetch(path, { ...transport, ...request } as ApiFetchOptions)
    }
  }
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, clientOf(value)]))
}

/**
 * Calls our API from its contract (docs/plans/api-contract.md): no path, method or type parameter
 * typed by hand. It goes through `apiFetch`, so errors, session changes and "Confirm it's you" work
 * as before.
 *
 * @example
 * const settings = await apiClient.admin.cafe.get()
 * await apiClient.admin.cafe.update({ version, name, logoAssetId })
 */
export const apiClient = clientOf(routes) as ApiClient<typeof apiContract>
