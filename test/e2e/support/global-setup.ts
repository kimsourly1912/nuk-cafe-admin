import { execSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { TestProject } from 'vitest/node'
import { FAKE_BAKONG_TOKEN, startFakeBakong } from './fake-bakong'
import { startFakeSentry } from '#server/tests/support/fake-sentry'
import { FAKE_TELEGRAM_TOKEN, startFakeTelegram } from './fake-telegram'
import type { ShopSeed } from './seed'
import { seedShop } from './seed'

declare module 'vitest' {
  export interface ProvidedContext {
    e2eHost: string
    /** The stand-in for Bakong the e2e server asks (`fake-bakong.ts`, D131). */
    fakeBakongUrl: string
    fakeTelegramUrl: string
    telegramAppHost: string
    /** A server that reports its errors to the stand-in for Sentry (`server/tests/support/fake-sentry.ts`, D331), and what that received. */
    sentryAppHost: string
    fakeSentryUrl: string
    /** The customer site's seeded data (`seed.ts`, D95). */
    shopSeed: ShopSeed
  }
}

const rootDir = fileURLToPath(new URL('../../..', import.meta.url))

/**
 * Everything the production build reads. Tests aren't in it: editing a test never needs a rebuild.
 * The tester docs layer (D295) is part of this build, so its files are too (not its tests).
 */
const BUILD_INPUTS = [
  'app', 'modules', 'server', 'shared', 'public', 'nuxt.config.ts', '.nuxtrc', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', '.env',
  'tester-docs/app', 'tester-docs/content', 'tester-docs/nuxt.config.ts', 'tester-docs/content.config.ts', 'tester-docs/schema.ts',
]
/**
 * The e2e build keeps its data (database, uploads) apart from the dev server's (`nuxt.config.ts` →
 * `hub.dir`), so tests never touch the database a developer works with (D95).
 */
const E2E_HUB_DIR = '.data/e2e'
/** Signs the seeded tables' QR tokens (the server gets the same secret). */
const E2E_QR_SECRET = 'e2e-qr-secret'
/** The e2e server's key for the cafes' Bakong tokens (D148): 32 bytes, base64. */
const E2E_BAKONG_KEY = Buffer.alloc(32, 7).toString('base64')
/** Written next to the build; any other `nuxt build` (staging, dev) cleans `.output` and removes it. */
const FINGERPRINT_FILE = join(rootDir, '.output', '.e2e-build-fingerprint')
/** Local builds skip Nitro's dependency tracing (D177); CI and `E2E_TRACE=1` keep it. */
const UNTRACED = !process.env.CI && !process.env.E2E_TRACE
/**
 * The untraced server imports its database connection from this file, which NuxtHub writes on every
 * `nuxt prepare`, `nuxt typecheck` or build (D249). A `pnpm typecheck` after the e2e build points it
 * at the dev database: the reused build's server then answers every page 500 ("no such table").
 */
const HUB_DB_FILE = join(rootDir, 'node_modules', '@nuxthub', 'db', 'db.mjs')
const pointsAtE2eDatabase = () => existsSync(HUB_DB_FILE) && readFileSync(HUB_DB_FILE, 'utf8').includes(`${E2E_HUB_DIR}/db/`)

/**
 * Builds the app once and serves it for every e2e file (`setup({ host: inject('e2eHost') })`),
 * instead of `@nuxt/test-utils` building once per file. Runs only when the e2e project runs.
 *
 * Locally the build is reused when nothing it reads has changed (D83): the fingerprint covers every
 * build input's path and content plus the `NUXT_*` and `NODE_ENV` variables. CI (`CI` set) always
 * builds; `E2E_REBUILD=1` forces a build.
 *
 * Locally the build also leaves dependencies untraced (D177): its server imports them from this
 * checkout's node_modules, which made a stale build about 3× faster. CI builds traced, like a
 * deployment; `E2E_TRACE=1` does the same locally.
 */
export default async function ({ provide }: TestProject) {
  const fingerprint = buildFingerprint()
  const reuse = !process.env.CI
    && !process.env.E2E_REBUILD
    && existsSync(join(rootDir, '.output', 'server', 'index.mjs'))
    && existsSync(FINGERPRINT_FILE)
    && readFileSync(FINGERPRINT_FILE, 'utf8') === fingerprint
    && (!UNTRACED || pointsAtE2eDatabase())
  if (reuse) {
    console.info('[e2e] Reusing the build: no build input changed (E2E_REBUILD=1 to force one).')
  }
  else {
    // The build migrates the e2e database; the seed below rebuilds it without NuxtHub's migration
    // record, so a leftover one would be migrated twice ("table already exists"). Start empty.
    rmSync(join(rootDir, E2E_HUB_DIR, 'db'), { recursive: true, force: true })
    execSync('pnpm nuxt build', { cwd: rootDir, stdio: 'inherit', env: { ...process.env, E2E_HUB_DIR, ...(UNTRACED ? { E2E_UNTRACED: '1' } : {}) } })
    writeFileSync(FINGERPRINT_FILE, fingerprint)
  }

  // A fresh database for every run: the customer site's tests read it (the admin's use mocks).
  const shopSeed = await seedShop(join(rootDir, E2E_HUB_DIR, 'db', 'sqlite.db'), E2E_QR_SECRET, { encryptionKey: E2E_BAKONG_KEY, token: FAKE_BAKONG_TOKEN })
  provide('shopSeed', shopSeed)

  // The counter's automatic KHQR check (D131) asks this stand-in instead of Bakong.
  const bakong = await startFakeBakong()
  provide('fakeBakongUrl', bakong.url)
  const telegram = await startFakeTelegram()
  provide('fakeTelegramUrl', telegram.url)

  const primary = await startApp(bakong.url)
  // The main suite includes behavior with Telegram off. Use a separate instance of the same
  // build and seeded database only for the Telegram report HTTP fixture.
  const sentry = await startFakeSentry()
  provide('fakeSentryUrl', sentry.reportsUrl)
  const servers = [primary.server]
  const stop = () => {
    for (const server of servers) server.kill()
    bakong.close()
    telegram.close()
    sentry.close()
  }
  try {
    const telegramApp = await startApp(bakong.url, telegram.url)
    servers.push(telegramApp.server)
    provide('telegramAppHost', telegramApp.host)
    // A bot without its webhook secret: that route answers 500, an error to report.
    const sentryApp = await startApp(bakong.url, undefined, { NUXT_PUBLIC_SENTRY_DSN: sentry.dsn, NUXT_TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_TOKEN, NUXT_TELEGRAM_BOT_USERNAME: 'NukCafeFixtureBot' })
    servers.push(sentryApp.server)
    provide('sentryAppHost', sentryApp.host)
  }
  catch (error) {
    stop()
    throw error
  }
  provide('e2eHost', primary.host)

  return stop
}

async function startApp(bakongUrl: string, telegramUrl?: string, settings: Record<string, string> = {}) {
  const port = await freePort()
  const host = `http://127.0.0.1:${port}`
  const preloadFiles = ['fake-password-ranges.mjs', 'keep-connections.mjs']
  if (telegramUrl) preloadFiles.push('redirect-telegram.mjs')
  const preloads = preloadFiles.flatMap(file => ['--import', pathToFileURL(join(rootDir, 'test/e2e/support', file)).href])
  const server = spawn(process.execPath, [...preloads, '.output/server/index.mjs'], {
    cwd: rootDir,
    // The Sample data page (D94) is on, like local and staging, so its tests can reach it.
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NUXT_PUBLIC_SAMPLE_DATA_ENABLED: 'true', NUXT_PUBLIC_SAMPLE_DATA_ENVIRONMENT: 'Test', NUXT_PUBLIC_STUDIO: 'true', NUXT_PUBLIC_MENU_STUDIO: 'true', NUXT_PUBLIC_SHOP_DESIGNER_SCENES: 'true', NUXT_PUBLIC_EXPLORE: 'true', NUXT_AI_ENABLED: 'true', NUXT_QR_SECRET: E2E_QR_SECRET,
      // Better Auth needs the site's address and a secret in a production build.
      NUXT_PUBLIC_SITE_URL: host,
      NUXT_BETTER_AUTH_SECRET: 'e2e-better-auth-secret-at-least-32-characters',
      NUXT_TELEGRAM_BOT_TOKEN: '',
      ...(telegramUrl && {
        NUK_E2E_TELEGRAM_URL: telegramUrl,
        NUXT_TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_TOKEN,
        NUXT_TELEGRAM_BOT_USERNAME: 'NukCafeFixtureBot',
        NUXT_TELEGRAM_WEBHOOK_SECRET: 'e2e-telegram-webhook-placeholder-safe',
        // The Terms and Privacy pages with a contact email (legal.test.ts); the main server has none.
        NUXT_PUBLIC_CONTACT_EMAIL: 'legal@cafe.test',
      }),
      NUXT_BAKONG_API_URL: bakongUrl,
      NUXT_BAKONG_ENCRYPTION_KEY: E2E_BAKONG_KEY,
      NUXT_PUBLIC_SENTRY_DSN: '',
      ...settings },
    stdio: 'ignore',
  })
  try {
    await waitUntilUp(host)
  }
  catch (error) {
    server.kill()
    throw error
  }
  return { host, server }
}

/** A hash of every build input (paths and contents, in a stable order) and the build's environment. */
function buildFingerprint() {
  const hash = createHash('sha256')
  const add = (path: string) => {
    if (!existsSync(path)) return
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) add(join(path, name))
      return
    }
    hash.update(relative(rootDir, path).replaceAll('\\', '/'))
    hash.update('\0')
    hash.update(readFileSync(path))
    hash.update('\0')
  }
  for (const input of BUILD_INPUTS) add(join(rootDir, input))
  const env = Object.entries(process.env)
    .filter(([key]) => key.startsWith('NUXT_') || key === 'NODE_ENV')
    .sort(([a], [b]) => a.localeCompare(b))
  hash.update(JSON.stringify(env))
  hash.update(E2E_HUB_DIR)
  hash.update(UNTRACED ? 'untraced' : 'traced')
  return hash.digest('hex')
}

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    }).on('error', reject)
  })
}

async function waitUntilUp(host: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if ((await fetch(host)).ok) return
    }
    catch {
      // not listening yet
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`e2e server did not start on ${host}`)
}
