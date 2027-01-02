import { Readable } from 'node:stream'
import { isContractProcedure } from '@orpc/contract'
import type { AnyContractRouter } from '@orpc/contract'
import { createError, isError } from 'h3'
import type { H3Event } from 'h3'
import { vi } from 'vitest'
import { apiContract, CAFE_SURFACES } from '#shared/contracts/api'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

/**
 * Asks a cafe's API routes for real: the contract's own handler, middlewares and access checks, on
 * the test's database and session. The test file mocks `#server/utils/db` itself (`vi.mock` is per
 * file) and unstubs the globals after each test.
 */

export interface ContractEntry { name: string, method: string, path: string }

function procedures(router: AnyContractRouter, prefix: string[] = []): ContractEntry[] {
  if (isContractProcedure(router)) return [{ name: prefix.join('.'), method: router['~orpc'].route.method ?? 'POST', path: router['~orpc'].route.path ?? '' }]
  return Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...prefix, key]))
}

/** Every route of a cafe (`/c/{slug}/…`) in the contract. */
export const cafeRoutes = procedures(apiContract).filter(entry => (CAFE_SURFACES as readonly string[]).includes(entry.name.split('.')[0]!))

export interface TestSession { user: Record<string, unknown>, session: { id: string, createdAt: Date } }

/** What Nitro auto-imports, for the handler outside Nitro: a server with a Telegram bot, sample data, Studio, Menu Studio and an assistant, so their routes get as far as the cafe. */
export async function stubApiServer(server: { db: () => Db, session: () => TestSession | null, onHeader?: (name: string, value: unknown) => void }) {
  vi.stubGlobal('useDb', server.db)
  vi.stubGlobal('getUserSession', async () => server.session())
  vi.stubGlobal('getRouterParam', (event: H3Event, name: string) => event.context.params?.[name])
  vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(`https://cafe.example${event.path}`))
  vi.stubGlobal('getHeader', (event: H3Event, name: string) => event.headers.get(name) ?? undefined)
  vi.stubGlobal('setResponseHeader', (_event: H3Event, name: string, value: unknown) => server.onHeader?.(name, value))
  const access = await import('#server/utils/access')
  for (const name of ['requireTenant', 'accountSession', 'workspaceSession', 'supportRequestOf'] as const) vi.stubGlobal(name, access[name])
  vi.stubGlobal('guestProofOf', async () => null)
  vi.stubGlobal('readIdParam', (await import('#server/utils/validation')).readIdParam)
  const telegram = await import('#server/utils/telegram')
  vi.stubGlobal('useTelegram', telegram.useTelegram)
  vi.stubGlobal('requireTelegram', telegram.requireTelegram)
  vi.stubGlobal('useTableQr', () => ({ secret: 'long-enough-test-secret', baseUrl: 'https://cafe.example' }))
  vi.stubGlobal('useBakong', async () => null)
  vi.stubGlobal('bakongTokenStorage', () => false)
  vi.stubGlobal('useRuntimeConfig', () => ({
    telegram: { botToken: '1:x', webhookSecret: 's'.repeat(40), botUsername: 'test_bot' },
    ai: { enabled: true, provider: 'anthropic', model: 'test', apiKey: 'test' },
    public: { sampleData: { enabled: true, environment: 'Test' }, studio: true, menuStudio: true },
  }))
  vi.stubGlobal('createError', createError)
}

export interface ApiRequest {
  slug: string
  branchId: string
  /** Other path parameters; random ids unless given. */
  params?: Record<string, string>
  query?: Record<string, string>
  body?: unknown
}

/** One request through the API's handler: the status, code and data it was refused with, or `ok`. */
export async function askApi(entry: ContractEntry, request: ApiRequest) {
  const { handleApiRequest } = await import('#server/orpc/handler')
  const params: Record<string, string> = { slug: request.slug, branchId: request.branchId, ...request.params }
  const path = `/api${entry.path.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? newId())}`
  const url = request.query ? `${path}?${new URLSearchParams(request.query)}` : path
  const event = { method: entry.method, path: url, context: {}, headers: new Headers({ 'content-type': 'application/json', 'idempotency-key': newId() }), node: { req: Object.assign(Readable.from([Buffer.from(JSON.stringify(request.body ?? {}))]), { url, method: entry.method, headers: {} }) } } as unknown as H3Event
  try {
    const response = await handleApiRequest(event)
    return { status: response?.status, code: response ? 'ok' : 'no route', data: undefined, body: await response?.json().catch(() => null) as unknown }
  }
  catch (error) {
    if (!isError(error)) throw error
    const data = error.data as { code?: string, plan?: unknown } | undefined
    return { status: error.statusCode, code: data?.code, data, body: null }
  }
}
