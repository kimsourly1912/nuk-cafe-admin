// The production Worker build in workerd with a local D1, for what Cloudflare counts: queries, rows
// read, rows written and SQL time per request. Nothing here reaches Cloudflare or any other service:
// every outgoing request ends in `fakeInternet`.
import { copyFileSync, cpSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { SECRET, SITE } from './requests.mjs'

const require = createRequire(import.meta.url)
const { Miniflare, Response, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare')

/** Telegram and the leaked-password service answer; anything else is refused and counted. */
function fakeInternet(calls) {
  return async (request) => {
    const url = new URL(request.url)
    calls.set(url.hostname, (calls.get(url.hostname) ?? 0) + 1)
    if (url.hostname === 'api.telegram.org') return Response.json({ ok: true, result: { message_id: 1, date: 1, chat: { id: 1, type: 'group' } } })
    if (url.hostname === 'api.pwnedpasswords.com') return new Response('00000000000000000000000000000000000:0\r\n')
    return new Response('The load test has no internet.', { status: 503 })
  }
}

/** Writes what SQLite still keeps beside a closed database into it: the log would be lost under another name. */
function foldLog(file) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
}

/** Starts the build in `build` on `dbFile`; `dir` is a new folder on the same disk. */
export async function startWorker(options) {
  const { build, dir, dbFile } = options
  mkdirSync(dir, { recursive: true })
  cpSync(build, join(dir, 'output'), { recursive: true })
  const server = join(dir, 'output/server')
  copyFileSync(fileURLToPath(new URL('measured-entry.mjs', import.meta.url)), join(server, 'load-entry.mjs'))
  const config = JSON.parse(readFileSync(join(server, 'wrangler.json'), 'utf8'))
  const files = readdirSync(server, { recursive: true }).filter(name => /\.(?:mjs|js|wasm)$/.test(name) && name !== 'load-entry.mjs')
  const internet = new Map()
  const settings = convertV4MiniflareOptions({
    modules: ['load-entry.mjs', ...files].map(name => ({ type: name.endsWith('.wasm') ? 'CompiledWasm' : 'ESModule', path: join(server, name) })),
    modulesRoot: server,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings: {
      ...config.vars,
      NUXT_PUBLIC_SITE_URL: SITE,
      NUXT_HUMAN_CHECK_ENABLED: 'false',
      NUXT_PUBLIC_HUMAN_CHECK_ENABLED: 'false',
      NUXT_BETTER_AUTH_SECRET: SECRET,
      NUXT_QR_SECRET: SECRET,
      NUXT_BAKONG_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      NUXT_TELEGRAM_BOT_TOKEN: '123:load-test-token',
      NUXT_TELEGRAM_BOT_USERNAME: 'LoadTestBot',
      NUXT_TELEGRAM_WEBHOOK_SECRET: SECRET,
    },
    d1Databases: { DB: 'load' },
    r2Buckets: { BLOB: 'load' },
    // Stand-in limiters with production's numbers.
    ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...limit }) => [name, limit])),
    outboundService: fakeInternet(internet),
    // The app's own log lines, one per refused or retried request.
    handleStructuredLogs: () => {},
    resourcePersistencePath: join(dir, 'state'),
    defaultPersistRoot: join(dir, 'state'),
  })
  // The first start makes the database's own file; the prepared one takes its place.
  let worker = new Miniflare(settings)
  await (await worker.getD1Database('DB')).prepare('select 1').run()
  await worker.dispose()
  const found = readdirSync(join(dir, 'state'), { recursive: true }).filter(name => name.endsWith('.sqlite') && name.includes('D1') && !name.endsWith('metadata.sqlite'))
  if (found.length !== 1) throw new Error(`Expected one D1 file, found ${found.join(', ') || 'none'}`)
  const target = join(dir, 'state', found[0])
  foldLog(target)
  foldLog(dbFile)
  // The prepared database itself under a second name, not a copy: a year is several gigabytes.
  renameSync(target, `${target}.first`)
  linkSync(dbFile, target)
  worker = new Miniflare(settings)
  await worker.ready
  let count = 0

  const call = (path, init) => worker.dispatchFetch(`${SITE}${path}`, init)
  return {
    internet,
    /** One request; `measure` adds what it cost in D1. */
    async send(request) {
      const id = request.measure ? `load-${++count}` : undefined
      const started = performance.now()
      const answer = await call(request.path, { method: request.method, headers: { ...request.headers, ...(id && { 'x-load-id': id }) }, body: request.body, redirect: 'manual' })
      const text = await answer.text()
      const ms = performance.now() - started
      const cost = id && await (await call(`/__load/note?id=${id}`)).json()
      return { status: answer.status, headers: answer.headers, text, ms, cost }
    },
    async cron(expression) {
      const id = `load-${++count}`
      const started = performance.now()
      await (await call(`/__load/cron?cron=${encodeURIComponent(expression)}`, { headers: { 'x-load-id': id } })).text()
      const cost = await (await call(`/__load/note?id=${id}`)).json()
      return { ms: performance.now() - started, cost }
    },
    async sql(sql, params = []) {
      const answer = await call('/__load/sql', { method: 'POST', body: JSON.stringify({ sql, params }) })
      if (!answer.ok) throw new Error(`${await answer.text()}: ${sql.slice(0, 200)}`)
      return answer.json()
    },
    async close() {
      await worker.dispose()
      foldLog(target)
    },
  }
}
