/** `virtual:api-routes`, made from `apiContract` by modules/api-routes.ts (D309). */
declare module 'virtual:api-routes' {
  /** One endpoint: method, path, and `1` when it takes an idempotency key. */
  export type ApiRoute = [method: string, path: string, requiresIdempotencyKey?: 1]
  export interface ApiRoutes { [name: string]: ApiRoute | ApiRoutes }
  const routes: ApiRoutes
  export default routes
}
