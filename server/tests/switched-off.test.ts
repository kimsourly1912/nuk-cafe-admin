import { Readable } from 'node:stream'
import { isContractProcedure } from '@orpc/contract'
import type { AnyContractRouter } from '@orpc/contract'
import { createError, isError } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { createAdmin, createTestDb, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'

// Studio, Menu Studio and the assistant where the environment switches them off (D324, D346, production): their routes
// answer 404 to an owner who otherwise has access, an AI key set or not. Each route is really asked,
// through the API's own handler and access checks.

interface Entry { name: string, method: string, path: string }
function procedures(router: AnyContractRouter, prefix: string[] = []): Entry[] {
  if (isContractProcedure(router)) return [{ name: prefix.join('.'), method: router['~orpc'].route.method ?? 'POST', path: router['~orpc'].route.path ?? '' }]
  return Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...prefix, key]))
}
const all = procedures(apiContract)
const studioRoutes = all.filter(entry => /^admin\.(layout|looks|itemLooks|layoutGroups)\./.test(entry.name))

const menuStudioRoutes = all.filter(entry => entry.name.startsWith('admin.menuDesigns.'))

/** The answer of a feature that doesn't exist on this server. */
const OFF = { status: 404, message: 'This page was not found.' }

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let branchId: string
let switches: { studio: boolean, menuStudio: boolean, assistant: boolean }

function eventOf(method: string, path: string) {
  return { method, path, context: { params: { slug: 'nuk' } }, headers: new Headers({ 'content-type': 'application/json', 'idempotency-key': newId() }), node: { req: Object.assign(Readable.from([Buffer.from('{}')]), { url: path, method, headers: {} }) } } as unknown as H3Event
}

async function answer(request: () => Promise<{ status: number } | undefined>) {
  try {
    return { status: (await request())?.status, message: null }
  }
  catch (error) {
    if (!isError(error)) throw error
    return { status: error.statusCode, message: error.message }
  }
}

async function ask(name: string) {
  const { handleApiRequest } = await import('#server/orpc/handler')
  const entry = all.find(route => route.name === name)!
  const path = `/api${entry.path.replace('{slug}', 'nuk').replace('{branchId}', branchId).replace(/\{\w+\}/g, () => newId())}`
  return answer(() => handleApiRequest(eventOf(entry.method, path)))
}

/** `POST …/assistant/chat`, up to reading its body: reaching that means the assistant let the owner in. */
async function askChat() {
  const { default: chat } = await import('#server/api/c/[slug]/admin/assistant/chat.post')
  return answer(async () => await chat(eventOf('POST', '/api/c/nuk/admin/assistant/chat')) as { status: number })
}

beforeEach(async () => {
  switches = { studio: false, menuStudio: false, assistant: false }
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  const owner = await createAdmin(db, 'owner@example.com')
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  vi.stubGlobal('useDb', () => db)
  vi.stubGlobal('getUserSession', async () => ({ user: { id: owner.userId, email: 'owner@example.com', name: 'X', role: 'customer', emailVerified: true }, session: { id: 'session-owner', createdAt: new Date() } }))
  vi.stubGlobal('getRouterParam', (event: H3Event, name: string) => event.context.params?.[name])
  vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(`https://cafe.example${event.path}`))
  vi.stubGlobal('getHeader', (event: H3Event, name: string) => event.headers.get(name) ?? undefined)
  vi.stubGlobal('setResponseHeader', () => {})
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  const access = await import('#server/utils/access')
  for (const name of ['requireTenant', 'requirePermission', 'workspaceSession', 'supportRequestOf'] as const) vi.stubGlobal(name, access[name])
  vi.stubGlobal('readIdParam', (await import('#server/utils/validation')).readIdParam)
  vi.stubGlobal('useTableQr', () => ({ url: async () => 'https://cafe.example/table/x' }))
  vi.stubGlobal('readValidBody', async () => {
    throw createError({ statusCode: 400, message: 'The body was read' })
  })
  vi.stubGlobal('useRuntimeConfig', () => ({
    // A key is set in both cases: the switch alone decides.
    ai: { enabled: switches.assistant, provider: 'anthropic', model: 'test', apiKey: 'test' },
    public: { studio: switches.studio, menuStudio: switches.menuStudio },
  }))
  vi.stubGlobal('requireAssistant', (await import('#server/utils/assistant')).requireAssistant)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Studio\'s routes', () => {
  it('are found', () => {
    expect(studioRoutes).toHaveLength(15)
  })

  it.each(studioRoutes.map(entry => [entry.name]))('%s is 404 for an owner when off, and there when on', async (name) => {
    expect(await ask(name)).toEqual(OFF)
    switches.studio = true
    expect((await ask(name)).message).not.toBe(OFF.message)
  })

  it('read as before when on', async () => {
    switches.studio = true
    for (const name of ['admin.layout.get', 'admin.layout.history', 'admin.looks.list', 'admin.itemLooks.list', 'admin.layoutGroups.list']) expect(await ask(name), name).toMatchObject({ status: 200 })
  })

  it('take nothing else with them: the branch and its tables answer', async () => {
    for (const name of ['admin.branches.get', 'admin.branches.options', 'admin.tables.list', 'counter.tables.list']) expect(await ask(name), name).toMatchObject({ status: 200 })
  })
})

describe('Menu Studio\'s routes', () => {
  it('are found', () => {
    expect(menuStudioRoutes).toHaveLength(8)
  })

  it.each(menuStudioRoutes.map(entry => [entry.name]))('%s is 404 for an owner when off, and there when on, whatever Studio is', async (name) => {
    switches.studio = true
    expect(await ask(name)).toEqual(OFF)
    switches.studio = false
    switches.menuStudio = true
    expect((await ask(name)).message).not.toBe(OFF.message)
  })

  it('read when on', async () => {
    switches.menuStudio = true
    for (const name of ['admin.menuDesigns.list', 'admin.menuDesigns.menu']) expect(await ask(name), name).toMatchObject({ status: 200 })
  })
})

describe('the assistant\'s routes, with an AI key set', () => {
  it('are 404 for an owner when off', async () => {
    expect(await ask('admin.assistant.status')).toEqual(OFF)
    expect(await askChat()).toEqual(OFF)
  })

  it('let the owner in when on', async () => {
    switches.assistant = true
    expect(await ask('admin.assistant.status')).toMatchObject({ status: 200 })
    expect(await askChat()).toEqual({ status: 400, message: 'The body was read' })
  })
})
