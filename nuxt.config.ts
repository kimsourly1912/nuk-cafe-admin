import { cpSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apiSessionRouteRules } from './shared/api-session-rules'
// Scheduled jobs, cron in UTC (docs/server/operations.md → Scheduled jobs): shared with System health (D192).
import { SCHEDULED_TASKS } from './shared/scheduled-tasks'

/**
 * Local and e2e builds (node-server preset) only: libsql loads its native binary with a computed
 * `require('@libsql/<platform>')` that Nitro's file tracer can't follow, so the built server crashed
 * at startup. After compiling, copy the installed binary package next to the traced `libsql`.
 * Cloudflare builds use D1 and never load libsql. Does nothing when libsql isn't installed.
 */
function copyLibsqlNativeBinary(serverDir: string) {
  let scopeDir: string
  try {
    const require = createRequire(import.meta.url)
    const libsqlEntry = createRequire(require.resolve('@libsql/client')).resolve('libsql')
    scopeDir = join(dirname(libsqlEntry), '..', '@libsql')
  }
  catch {
    return
  }
  if (!existsSync(join(serverDir, 'node_modules', 'libsql'))) return
  for (const name of readdirSync(scopeDir)) {
    cpSync(join(scopeDir, name), join(serverDir, 'node_modules', '@libsql', name), { recursive: true, dereference: true })
  }
}

/**
 * Response headers for every route in production (D48). Scripts still allow `'unsafe-inline'`: the
 * SPA shell carries Nuxt's inline config script and the color-mode script, whose content changes
 * per environment. A nonce-based script policy comes with server rendering (step 5.2). Everything
 * else is locked to this origin (connections also to the page's own `blob:` URLs, D274); only public
 * menu documents allow the automatic analytics script, and only the tester docs WebAssembly (D295).
 */
interface SecurityHeaderOptions {
  /** A cafe's public menu: Cloudflare's automatic analytics script. */
  publicMenu?: boolean
  /** Explore's nearby list (D275): the position, on a tap. */
  location?: boolean
  /** The tester docs (D295): Nuxt Content's in-browser SQLite is WebAssembly. */
  webAssembly?: boolean
}
function securityHeaders(options: SecurityHeaderOptions = {}): Record<string, string> {
  const { publicMenu = false, location = false, webAssembly = false } = options
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'unsafe-inline'${webAssembly ? ` 'wasm-unsafe-eval'` : ''} https://challenges.cloudflare.com${publicMenu ? ' https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/' : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    // `blob:`: a 3D model's textures load through a `blob:` URL the page itself made (three.js's
    // GLTFLoader → ImageBitmapLoader → fetch; QS4, D274). It reaches no other origin.
    `connect-src 'self' blob:`,
    `frame-src https://challenges.cloudflare.com`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ].join('; ')
  return {
    'content-security-policy': csp,
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin',
    // SPA navigation keeps the initial document's policy, including when entering Google sign-in.
    'cross-origin-opener-policy': 'same-origin-allow-popups',
    // Explore's nearby list asks for the position on a tap (D275 step E4): only a cafe's menu and
    // Explore documents allow it, for this origin only (no frame); everything else denies it.
    'permissions-policy': `camera=(), microphone=(), geolocation=(${location ? 'self' : ''}), payment=()`,
  }
}

/**
 * Automatic Cloudflare analytics stays on-origin and is allowed only on public menu documents.
 * `testerDocs`: the builds that carry the tester docs layer (D295); never a production build.
 */
function deployedSecurityRules(options: { testerDocs: boolean }) {
  // Cloudflare must not inject analytics into documents whose address can carry a bearer token.
  const tokenEntryHeaders = { ...securityHeaders(), 'cache-control': 'no-store, no-transform' }
  return {
    '/**': { headers: securityHeaders() },
    // The returning popup must keep the provider document's unsafe-none policy (D261).
    '/google-callback': { headers: { 'cross-origin-opener-policy': 'unsafe-none', 'cache-control': 'no-store' } },
    // A cafe's menu: Explore opens from it in the same document, so it carries Explore's location rule.
    '/c/*': { headers: securityHeaders({ publicMenu: true, location: true }) },
    '/c/*/explore': { headers: securityHeaders({ location: true }) },
    ...(options.testerDocs
      ? {
          '/docs': { headers: securityHeaders({ webAssembly: true }) },
          '/docs/**': { headers: securityHeaders({ webAssembly: true }) },
        }
      : {}),
    '/table/**': { headers: tokenEntryHeaders },
    '/reset-password': { headers: tokenEntryHeaders },
    '/verify-email': { headers: tokenEntryHeaders },
    '/email-verified': { headers: tokenEntryHeaders },
  }
}

/**
 * Staging on Cloudflare (D53, D211): `nuxt build --envName staging` builds a Worker for
 * `staging.angder.app` with its own D1 database and R2 bucket. Secrets
 * (`NUXT_BETTER_AUTH_SECRET`, `NUXT_QR_SECRET`, …) are Worker secrets, never in this file.
 */
const STAGING = {
  worker: 'nuk-cafe-staging',
  domain: 'staging.angder.app',
  siteUrl: 'https://staging.angder.app',
  d1DatabaseId: '33752107-bc40-4c31-8ff0-d3c50dc6a3a2',
  // Where the Worker runs: beside that database (Singapore, D308). It must follow the database if that moves.
  region: 'aws:ap-southeast-1',
  r2Bucket: 'nuk-cafe-staging-media',
  mail: { from: 'staging@mail.angder.app', fromName: 'Angder (staging)' },
  // Sentry's DSN (D331), public; one project for both environments, told apart by the `environment` tag.
  // Empty: error tracking is off and the browser's source maps aren't made.
  sentryDsn: 'https://321a0e29bcc2873f8f820a0f554f088f@o4512695882088449.ingest.us.sentry.io/4512695888576512',
}

/**
 * Production on Cloudflare (D211): `nuxt build --envName prod` builds a Worker for
 * `angder.app`. Nothing is shared with staging: its own D1, R2, rate-limit namespaces and secrets.
 */
const PRODUCTION = {
  worker: 'nuk-cafe-production',
  domain: 'angder.app',
  siteUrl: 'https://angder.app',
  d1DatabaseId: '755fb73c-36fc-4fb3-885a-9ea25117f019',
  // Where the Worker runs: beside that database (Singapore, D308, D312). It must follow the database if that moves.
  region: 'aws:ap-southeast-1',
  r2Bucket: 'nuk-cafe-production-media',
  mail: { from: 'no-reply@mail.angder.app', fromName: 'Angder' },
  // Sentry's DSN (D331), public; one project for both environments, told apart by the `environment` tag.
  // Empty: error tracking is off and the browser's source maps aren't made.
  sentryDsn: 'https://321a0e29bcc2873f8f820a0f554f088f@o4512695882088449.ingest.us.sentry.io/4512695888576512',
}

/** Where a cafe or a visitor reaches the platform: public, the same in both environments (D328). */
const CONTACT_VARS = {
  NUXT_PUBLIC_CONTACT_TELEGRAM: 'RMSTitanic1912',
  NUXT_PUBLIC_CONTACT_EMAIL: 'kimsur61@gmail.com',
}

/**
 * Cloudflare Email Sending (D212): the Worker's `EMAIL` binding, allowed to send only from the
 * environment's own address on the onboarded domain `mail.angder.app`.
 */
function mailConfig(mail: { from: string, fromName: string }) {
  return {
    vars: { NUXT_MAIL_FROM: mail.from, NUXT_MAIL_FROM_NAME: mail.fromName },
    // Nitro's Wrangler type predates the sender allowlist; Wrangler 4 reads it.
    binding: { send_email: [{ name: 'EMAIL', allowed_sender_addresses: [mail.from] }] } as Record<string, unknown>,
  }
}

/**
 * Per-address and per-account limits (D121, D321, D325, server/utils/rate-limit.ts): Cloudflare's Workers
 * rate-limit bindings, no custom domain needed. Generous, since the cafe's Wi-Fi is one address for
 * many customers: a person ordering makes a few quotes a minute, a script thousands. The namespace
 * ids only need to be unique in the Cloudflare account; a production Worker uses its own.
 * Changing one means changing `scripts/check-release.mjs` too, which refuses the build otherwise (D329).
 */
const RATE_LIMITS = [
  { name: 'RATE_LIMIT_QUOTE', namespace_id: '1001', simple: { limit: 120, period: 60 as const } },
  { name: 'RATE_LIMIT_PUBLIC', namespace_id: '1002', simple: { limit: 600, period: 60 as const } },
  // Placing orders (D156): a busy cafe's Wi-Fi places a few a minute; a script, hundreds.
  { name: 'RATE_LIMIT_ORDERS', namespace_id: '1003', simple: { limit: 20, period: 60 as const } },
  // Deleting an account (D237): each try checks a password. Cloudflare counts per 10 or 60 seconds only.
  { name: 'RATE_LIMIT_ACCOUNT', namespace_id: '1004', simple: { limit: 3, period: 60 as const } },
  // Browser diagnostics (D149): one per second on average without using the public API budget.
  { name: 'RATE_LIMIT_CLIENT_ERRORS', namespace_id: '1005', simple: { limit: 60, period: 60 as const } },
  // New guests (D321): above RATE_LIMIT_ORDERS, so a shared Wi-Fi is never refused here first.
  { name: 'RATE_LIMIT_GUESTS', namespace_id: '1006', simple: { limit: 30, period: 60 as const } },
  // Pages and photos: a full cafe opening the menu at once, about 40 photos each.
  { name: 'RATE_LIMIT_PAGES', namespace_id: '1007', simple: { limit: 300, period: 60 as const } },
  { name: 'RATE_LIMIT_MEDIA', namespace_id: '1008', simple: { limit: 6000, period: 60 as const } },
  // Signed-in reads, counted per account (D321). One counter screen asks about 10 times a minute.
  { name: 'RATE_LIMIT_MY_ORDERS', namespace_id: '1009', simple: { limit: 60, period: 60 as const } },
  { name: 'RATE_LIMIT_COUNTER', namespace_id: '1010', simple: { limit: 600, period: 60 as const } },
  { name: 'RATE_LIMIT_REPORTS', namespace_id: '1011', simple: { limit: 120, period: 60 as const } },
  { name: 'RATE_LIMIT_CONSOLE', namespace_id: '1012', simple: { limit: 60, period: 60 as const } },
  // Everything else signed in, per account and cost group (D325, server/utils/cost-groups.ts). A
  // counter's writes count nowhere.
  { name: 'RATE_LIMIT_ACCOUNT_REQUESTS', namespace_id: '1013', simple: { limit: 300, period: 60 as const } },
  { name: 'RATE_LIMIT_UPLOADS', namespace_id: '1014', simple: { limit: 30, period: 60 as const } },
  { name: 'RATE_LIMIT_MESSAGES', namespace_id: '1015', simple: { limit: 30, period: 60 as const } },
  // Who is signed in (D327): asked on every page load and return to a tab, by everyone on the cafe's Wi-Fi.
  { name: 'RATE_LIMIT_SESSION', namespace_id: '1016', simple: { limit: 600, period: 60 as const } },
]
/** The same limits in production's own namespaces (2001…), so the two environments never share a counter. */
const PRODUCTION_RATE_LIMITS = RATE_LIMITS.map(limit => ({
  ...limit,
  namespace_id: String(Number(limit.namespace_id) + 1000),
}))

/**
 * The most CPU time one request or scheduled run may use (D329); waiting for D1, R2 or Telegram doesn't
 * count. Cloudflare's default is 30 seconds. `scripts/check-release.mjs` checks it before a deploy.
 */
const WORKER_LIMITS = { cpu_ms: 10_000 }

/**
 * Source maps for Sentry (D331): the server's as always; the browser's only with a DSN, without a link
 * to them in the scripts. `moveBrowserSourceMaps` takes them out of what visitors can download.
 */
const sourceMaps = (sentryDsn: string) => ({ server: true, client: sentryDsn ? 'hidden' as const : false })
function moveBrowserSourceMaps(publicDir: string) {
  const [from, to] = [join(publicDir, '_nuxt'), join(publicDir, '..', 'source-maps', '_nuxt')]
  const maps = existsSync(from) ? readdirSync(from).filter(name => name.endsWith('.map')) : []
  if (maps.length) mkdirSync(to, { recursive: true })
  for (const name of maps) renameSync(join(from, name), join(to, name))
}

/** How long one render of the customer menu page is reused (D122). */
const MENU_PAGE_CACHE_SECONDS = 60
/** How long one render of the platform's page at `/` is reused (D221). */
const PLATFORM_HOME_CACHE_SECONDS = 3600

// Nitro's older Wrangler type lacks query redaction; Wrangler 4.141 supports it (D215).
// Keep the schema-validated settings together for both environment builds.
const WORKER_OBSERVABILITY = { enabled: true, redact_query_string: true }

/**
 * The tester docs at `/docs` (D295, `tester-docs/`): a layer for the dev server, the e2e build
 * (`$production`) and staging only. `--envName prod` replaces `$production`, and the `prod` block
 * names no layer, so a production build has no docs page, content or Nuxt Content. Not under
 * `layers/`, which Nuxt would extend in every build. `tester-docs/tests/build.test.ts` checks it.
 */
const TESTER_DOCS_LAYER = ['./tester-docs']

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@nuxt/eslint', '@nuxt/ui', '@nuxt/test-utils/module', '@nuxthub/core', '@nuxtjs/better-auth'],
  $development: {
    extends: TESTER_DOCS_LAYER,
    runtimeConfig: { ai: { enabled: true }, public: { sampleData: { enabled: true, environment: 'Local' }, studio: true, menuStudio: true, shopDesignerScenes: true, explore: true } },
  },
  $env: {
    // Named `prod`, not `production`: without `--envName`, c12 uses NODE_ENV, so a block named
    // `production` would turn every plain production build (the e2e suite's Node server) into this
    // Worker. `--envName prod` replaces `$production`, so the security headers are repeated here.
    // Never the Sample data variables (D94).
    prod: {
      runtimeConfig: { humanCheck: { enabled: true }, public: { googleAuth: { enabled: true }, humanCheck: { enabled: true, siteKey: '0x4AAAAAAFm5duhYy7YUelxB' }, sentry: { environment: 'production' } } },
      sourcemap: sourceMaps(PRODUCTION.sentryDsn),
      routeRules: deployedSecurityRules({ testerDocs: false }),
      nitro: {
        preset: 'cloudflare_module',
        cloudflare: {
          wrangler: {
            name: PRODUCTION.worker,
            // Pages and APIs ask D1 several times in turn, so they run near it, not near the visitor
            // (D308). Static assets are still served near the visitor. Nitro's type predates `region`.
            ...({ placement: { region: PRODUCTION.region } } as Record<string, unknown>),
            routes: [{ pattern: PRODUCTION.domain, custom_domain: true }],
            workers_dev: false,
            preview_urls: false,
            observability: WORKER_OBSERVABILITY,
            limits: WORKER_LIMITS,
            vars: {
              NUXT_PUBLIC_SITE_URL: PRODUCTION.siteUrl,
              NUXT_PUBLIC_SENTRY_DSN: PRODUCTION.sentryDsn,
              // Google sign-in (D336); the client ID and secret are Worker secrets.
              NUXT_PUBLIC_GOOGLE_AUTH_ENABLED: 'true',
              ...CONTACT_VARS,
              NUXT_HUMAN_CHECK_ENABLED: 'true',
              NUXT_PUBLIC_HUMAN_CHECK_ENABLED: 'true',
              NUXT_PUBLIC_HUMAN_CHECK_SITE_KEY: '0x4AAAAAAFm5duhYy7YUelxB',
              ...mailConfig(PRODUCTION.mail).vars,
              // Job failures reach no chat (D221), so the independent health check (D168) reports
              // notification generation stale for 5 minutes and deliveries overdue for 15. Needs
              // the Telegram secrets: without a bot, generation never runs and health stays 503.
              NUXT_MAINTENANCE_NOTIFICATION_MAX_AGE_SECONDS: '300',
              NUXT_MAINTENANCE_DELIVERY_MAX_AGE_SECONDS: '900',
              // No NUXT_PUBLIC_STUDIO, NUXT_PUBLIC_MENU_STUDIO or NUXT_AI_ENABLED: Studio, Menu Studio and
              // the AI assistant are off here until they are stable (D324, D346).
            },
            ...mailConfig(PRODUCTION.mail).binding,
            triggers: { crons: Object.keys(SCHEDULED_TASKS) },
            ...({ ratelimits: PRODUCTION_RATE_LIMITS } as Record<string, unknown>),
          },
        },
      },
      hub: {
        db: { dialect: 'sqlite', casing: 'snake_case', connection: { databaseId: PRODUCTION.d1DatabaseId } },
        blob: { driver: 'cloudflare-r2', binding: 'BLOB', bucketName: PRODUCTION.r2Bucket },
      },
    },
    staging: {
      extends: TESTER_DOCS_LAYER,
      runtimeConfig: { humanCheck: { enabled: true }, public: { googleAuth: { enabled: true }, humanCheck: { enabled: true, siteKey: '0x4AAAAAAFm5caeAd9ORYnJa' }, sentry: { environment: 'staging' } } },
      sourcemap: sourceMaps(STAGING.sentryDsn),
      // `--envName staging` replaces `$production` (one environment block applies), so the security
      // headers are repeated here.
      routeRules: deployedSecurityRules({ testerDocs: true }),
      nitro: {
        preset: 'cloudflare_module',
        cloudflare: {
          wrangler: {
            name: STAGING.worker,
            // Pages and APIs ask D1 several times in turn, so they run near it, not near the visitor
            // (D308). Static assets are still served near the visitor. Nitro's type predates `region`.
            ...({ placement: { region: STAGING.region } } as Record<string, unknown>),
            // Served only at its own domain (D211): no second `workers.dev` or preview origin.
            routes: [{ pattern: STAGING.domain, custom_domain: true }],
            workers_dev: false,
            preview_urls: false,
            // Workers Logs: the structured logs (docs/server/operations.md → Monitoring).
            observability: WORKER_OBSERVABILITY,
            limits: WORKER_LIMITS,
            // Public, not secret: Better Auth's base URL and the only trusted origin.
            vars: {
              NUXT_PUBLIC_SITE_URL: STAGING.siteUrl,
              NUXT_PUBLIC_SENTRY_DSN: STAGING.sentryDsn,
              ...CONTACT_VARS,
              // Staging is configured by the owner. Keep its public rollout flag on redeploy.
              NUXT_PUBLIC_GOOGLE_AUTH_ENABLED: 'true',
              NUXT_HUMAN_CHECK_ENABLED: 'true',
              NUXT_PUBLIC_HUMAN_CHECK_ENABLED: 'true',
              NUXT_PUBLIC_HUMAN_CHECK_SITE_KEY: '0x4AAAAAAFm5caeAd9ORYnJa',
              // Its own sender, so staging's mail is never mistaken for production's.
              ...mailConfig(STAGING.mail).vars,
              // The Sample data page (D94): test data can be loaded and reset here.
              NUXT_PUBLIC_SAMPLE_DATA_ENABLED: 'true',
              NUXT_PUBLIC_SAMPLE_DATA_ENVIRONMENT: 'Staging',
              // Studio, the shop designer (D324): off in production until it is stable.
              NUXT_PUBLIC_STUDIO: 'true',
              // Menu Studio (D346): the same.
              NUXT_PUBLIC_MENU_STUDIO: 'true',
              // The shop designer's surroundings, internal until they pass the benchmark (D274, 3h).
              NUXT_PUBLIC_SHOP_DESIGNER_SCENES: 'true',
              // Explore (D275): internal until the owner's phone review (step E6).
              NUXT_PUBLIC_EXPLORE: 'true',
              // The AI assistant (D107, D108; owner, 2026-09-30): OpenAI. The key is the Worker
              // secret NUXT_AI_API_KEY, set by the owner; without it the assistant stays off.
              NUXT_AI_ENABLED: 'true',
              NUXT_AI_PROVIDER: 'openai',
              NUXT_AI_MODEL: 'gpt-5.4-mini',
            },
            ...mailConfig(STAGING.mail).binding,
            // Cloudflare calls the Worker on these; Nitro runs the matching tasks.
            triggers: { crons: Object.keys(SCHEDULED_TASKS) },
            // Nitro's Wrangler type predates rate-limit bindings; Wrangler 4 reads them (checked in the
            // built wrangler.json).
            ...({ ratelimits: RATE_LIMITS } as Record<string, unknown>),
          },
        },
      },
      hub: {
        // NuxtHub binds these as `DB` and `BLOB` and points D1 at our migrations.
        db: { dialect: 'sqlite', casing: 'snake_case', connection: { databaseId: STAGING.d1DatabaseId } },
        blob: { driver: 'cloudflare-r2', binding: 'BLOB', bucketName: STAGING.r2Bucket },
      },
    },
  },
  $production: {
    // The e2e build (a plain production build) has the tester docs, as staging does (D295).
    extends: TESTER_DOCS_LAYER,
    // Security headers (docs/server/security.md → Request protection). Production builds only: the
    // Vite dev server needs inline scripts and a websocket. The e2e suite runs a production build.
    routeRules: deployedSecurityRules({ testerDocs: true }),
  },
  // The customer site is server-rendered (D45, D95); the admin workspace stays a SPA
  // (`routeRules` below). Counter screens will be SPAs too.
  ssr: true,
  // The e2e build only (D251): Vue's production build logs a hydration mismatch as one line without
  // the element; this keeps its detailed warning, which the e2e suite reports (browser-problems.ts).
  // Deployed builds stay without it.
  ...(process.env.E2E_HUB_DIR ? { debug: { hydration: true } } : {}),
  devtools: { enabled: true },
  app: {
    head: {
      title: 'NUK Cafe',
      htmlAttrs: { lang: 'en' },
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
  css: ['@/assets/css/tailwind.css'],
  // Page addresses match their exact case (D226): `/C/nuk` is a 404, not the menu. The cafe check
  // (server/middleware/31.cafe-pages.ts), splitTenantUrl and the route rules all read lowercase
  // paths; a router that also opened other spellings let them skip those checks.
  router: { options: { sensitive: true } },
  // Light unless the person picks dark with the color-mode button (D96): the system setting is
  // ignored. The choice is kept in this browser (localStorage `nuxt-color-mode`) and applied before
  // the first paint by the color-mode script, on server-rendered and browser-only pages alike.
  colorMode: { preference: 'light', fallback: 'light' },
  runtimeConfig: {
    // NUXT_GOOGLE_AUTH_CLIENT_ID / NUXT_GOOGLE_AUTH_CLIENT_SECRET (Worker secrets).
    googleAuth: { clientId: '', clientSecret: '' },
    // Only deployed environments enable the account browser gate (D217).
    humanCheck: { enabled: false, secret: '' },
    // NUXT_MAINTENANCE_OUTBOX_RETENTION_DAYS: sent messages are deleted after this many days (D322); 0 keeps them.
    maintenance: { outboxRetentionDays: 30, notificationMaxAgeSeconds: 0, deliveryMaxAgeSeconds: 0 },
    // The dev server's test accounts (server/tasks/dev/, D209): NUXT_DEV_ACCOUNTS_PASSWORD, else DEV_PASSWORD.
    devAccounts: { password: '' },
    // Account emails (docs/server/operations.md → Email, D212): sent through the Worker's `EMAIL`
    // binding (Cloudflare Email Sending) from NUXT_MAIL_FROM, named NUXT_MAIL_FROM_NAME. Without the
    // binding the dev server prints mail to the console; a production build refuses to (the links are secrets).
    // NUXT_MAIL_APP_NAME: the platform's name in the emails' text (owner, 2026-10-26, D213).
    mail: { from: '', fromName: '', appName: 'Angder' },
    // Table QR codes (D91, docs/server/operations.md → Configuration): NUXT_QR_SECRET, a long random
    // secret per environment. Changing it invalidates every printed QR. Deployed builds refuse to
    // serve table QRs without it; the dev server uses a local one.
    qrSecret: '',
    // The AI assistant (phase 9, D107, D108; docs/server/operations.md → Configuration):
    // NUXT_AI_ENABLED (on for the dev server, staging and the e2e server; off in production, D324),
    // NUXT_AI_PROVIDER (anthropic | openai | google | openai-compatible), NUXT_AI_MODEL,
    // NUXT_AI_API_KEY (a secret), NUXT_AI_BASE_URL (openai-compatible only), NUXT_AI_DAILY_LIMIT.
    // Without the switch or without a key the assistant is off: its routes answer 404.
    ai: { enabled: false, provider: '', model: '', apiKey: '', baseUrl: '', dailyLimit: 100 },
    // Telegram (step 8.1c, D112; docs/server/operations.md → Telegram): NUXT_TELEGRAM_BOT_TOKEN (a
    // secret, from @BotFather), NUXT_TELEGRAM_BOT_USERNAME (without @), NUXT_TELEGRAM_WEBHOOK_SECRET
    // (a secret, 32+ letters/digits). Without a token Telegram is off: its routes answer 404.
    telegram: { botToken: '', botUsername: '', webhookSecret: '' },
    // Checking counter KHQRs with Bakong (step 10.15b, D131; docs/server/operations.md → KHQR): each
    // cafe saves its own token on Payments, sealed with NUXT_BAKONG_ENCRYPTION_KEY (a secret: 32
    // random bytes, base64; T2d, D148). Without the key no token can be saved and cashiers confirm by
    // hand. NUXT_BAKONG_API_URL: Bakong's own unless a relay stands in front of it.
    bakong: { encryptionKey: '', apiUrl: 'https://api-bakong.nbc.gov.kh' },
    public: {
      // Enable only after configuring the matching private Google OAuth credentials.
      googleAuth: { enabled: false },
      humanCheck: { enabled: false, siteKey: '' },
      // NUXT_PUBLIC_CONTACT_TELEGRAM: the platform's Telegram username, without the @ (D328). Empty: no
      // contact button anywhere. Deployed environments set it in `wrangler.vars` (`CONTACT_VARS`).
      // NUXT_PUBLIC_CONTACT_EMAIL: the address on the Terms and Privacy pages. Empty: they say it will be
      // added. Deployed environments set it in `wrangler.vars` too.
      contact: { telegram: '', email: '' },
      // NUXT_PUBLIC_SENTRY_DSN: where unexpected errors are reported (D331). Empty: nothing is loaded or
      // sent, and the content security policy doesn't name Sentry. Deployed: `sentryDsn` above.
      sentry: { dsn: '', environment: 'local' },
      // NUXT_PUBLIC_CAFE_TIME_ZONE: the zone schedule times are in (one branch, D41).
      cafeTimeZone: 'Asia/Phnom_Penh',
      // The Sample data page (D94): on for the dev server and staging (NUXT_PUBLIC_SAMPLE_DATA_ENABLED,
      // NUXT_PUBLIC_SAMPLE_DATA_ENVIRONMENT names the environment on the page). Off everywhere else:
      // production never gets it, and its routes answer 404.
      sampleData: { enabled: false, environment: '' },
      // Studio, the shop designer, with its furniture looks (D324): on for the dev server, staging and
      // the e2e server (NUXT_PUBLIC_STUDIO); off in production until it is stable, where its pages and
      // routes answer 404. Saved layouts and looks stay.
      studio: false,
      // Menu Studio, the printed menus and posters (D346): its own switch (NUXT_PUBLIC_MENU_STUDIO), on and
      // off where Studio is; off, its pages and routes answer 404. Saved designs stay.
      menuStudio: false,
      // The shop designer's surroundings and their benchmark (D274, step 3h): internal, on for the dev
      // server, staging and the e2e server (NUXT_PUBLIC_SHOP_DESIGNER_SCENES) until the Neighborhood
      // lane passes its benchmark; off in production.
      shopDesignerScenes: false,
      // Explore, the café world (D275, docs/plans/explore.md): internal, on for the dev server, staging
      // and the e2e server (NUXT_PUBLIC_EXPLORE) until the owner's phone review; off in production,
      // where its page answers 404.
      explore: false,
    },
  },
  routeRules: {
    // Recovery tokens are read in client memory only; SSR would serialize the entry URL in its payload.
    '/reset-password': { ssr: false },
    '/email-verified': { ssr: false },
    // A cafe's pages live under its address, `/c/<slug>/…` (D141); `*` is the cafe.
    // The admin workspace renders in the browser only: its pages need the staff session and never
    // need search engines (D95).
    '/c/*/admin': { ssr: false },
    '/c/*/admin/**': { ssr: false },
    // A table's QR link stores the table in this tab and moves on to the menu: browser work only.
    '/table/**': { ssr: false },
    // Checkout and a customer's order are theirs alone and read browser storage and the session:
    // browser work only, like a table's QR link (D100).
    '/c/*/checkout': { ssr: false },
    '/c/*/explore': { ssr: false },
    '/c/*/orders': { ssr: false },
    '/c/*/orders/**': { ssr: false },
    // The customer's own account (D341): never rendered or cached for everyone.
    '/c/*/account': { ssr: false },
    // The counter workspace, like the admin: the staff session, no search engines (D102).
    '/c/*/counter': { ssr: false },
    '/c/*/counter/**': { ssr: false },
    // The platform console (D142): the platform team's session, no search engines.
    '/platform': { ssr: false },
    '/platform/**': { ssr: false },
    // Your cafes (T2c, D144): the signed-in account's own list, read in the browser.
    '/cafes': { ssr: false },
    // Request a cafe (D288): the signed-in account's own form.
    '/cafes/**': { ssr: false },
    // A cafe's menu (D122): the same page for everyone (the account is read in the browser), so
    // one render serves every visitor for a minute, refreshed in the background; cached per address,
    // so per cafe. Rendering it costs ~10× the menu data. Sold-out marks and the open state can lag
    // up to a minute; checkout checks everything again. Off in the e2e build, whose tests change the
    // menu and reload at once.
    ...(process.env.E2E_HUB_DIR ? {} : { '/c/*': { swr: MENU_PAGE_CACHE_SECONDS } }),
    // The platform's page (D221): the same for everyone, no session and no data, so one render
    // serves every visitor; it changes only with a deploy, which starts a new cache.
    '/': { swr: PLATFORM_HOME_CACHE_SECONDS },
    // The Terms and Privacy pages: the same.
    '/terms': { swr: PLATFORM_HOME_CACHE_SECONDS },
    '/privacy': { swr: PLATFORM_HOME_CACHE_SECONDS },
    // Session gate per surface (@nuxtjs/better-auth), a second line behind each route's own
    // requirePermission / requireBranchPermission / requireCustomer (docs/server/security.md). A
    // session only: who may use the admin is a role in the tenant (D135), which the gate can't see.
    // Each cafe's API lives under its address, `/api/c/<slug>/…` (D140).
    ...apiSessionRouteRules,
    // API responses are personal or change often; a public route opts in to caching explicitly.
    '/api/**': { headers: { 'cache-control': 'no-store' } },
  },
  // Every open tab asks every 5 minutes whether a newer build was deployed (Nuxt's `builds/latest.json`,
  // default: hourly). Counter tablets stay open all day; `plugins/new-version.client.ts` offers the
  // reload and takes it on the next page change (D149).
  // `manual`: `plugins/new-version.client.ts` loads a page again in place of Nuxt's plugin (D338).
  experimental: { checkOutdatedBuildInterval: 5 * 60_000, emitRouteChunkError: 'manual' },
  compatibilityDate: '2025-07-15',
  nitro: {
    // Scheduled jobs and the seed task (docs/server/operations.md).
    experimental: { tasks: true },
    // Cron in UTC. On Cloudflare they become Worker cron triggers; in dev Nitro runs them itself.
    scheduledTasks: SCHEDULED_TASKS,
  },
  hub: {
    // The e2e build keeps its data apart (test/e2e/support/global-setup.ts, D95); everything else uses .data.
    ...(process.env.E2E_HUB_DIR ? { dir: process.env.E2E_HUB_DIR } : {}),
    blob: true,
    db: {
      dialect: 'sqlite',
      casing: 'snake_case',
      // Local SQLite (dev and e2e, D103): wait up to 5 s for another writer to finish instead of
      // failing at once with SQLITE_BUSY (a second process writing to the file, e.g. a test). D1,
      // on staging and in production, has no file lock and ignores it.
      connection: { timeout: 5000 },
    },
  },
  vite: {
    // Pre-bundle deps that Vite's start-up scan can't see: imports reached only through Nuxt's
    // auto-imports (a transform) are found late, which re-bundles and reloads the dev page.
    // valibot: shared contracts via auto-imported app/utils (e.g. client-errors.ts).
    optimizeDeps: { include: ['valibot'] },
  },
  hooks: {
    // Better Auth's module also keeps a session in the app: a plugin that holds every browser-only
    // page back until `get-session` answers, its client library, and a page middleware for `auth`
    // rules on pages. Nothing here reads any of it (D313): each workspace and the customer's account
    // read their own session (docs/reference/auth.md), and the server's gate is `routeRules` above
    // plus each route's own check. The module's server half stays, the cookie's daily renewal with it.
    // (Not `app:resolve`: modules add their middleware there, after this file's hooks.)
    'app:templates'(app) {
      const fromAuthModule = (path: string) => path.replaceAll('\\', '/').includes('/@nuxtjs/better-auth/')
      app.plugins = app.plugins.filter(plugin => !fromAuthModule(plugin.src))
      app.middleware = app.middleware.filter(middleware => !fromAuthModule(middleware.path))
    },
    // Sentry's code loads at the first error (D331): no hint for browsers to fetch it when idle.
    'build:manifest'(manifest) {
      for (const [id, file] of Object.entries(manifest)) if (id.endsWith('error-tracking.browser.ts')) file.prefetch = false
    },
    // After the copy, before the server's list of public files is made.
    'nitro:build:public-assets'(nitro) {
      moveBrowserSourceMaps(nitro.options.output.publicDir)
    },
    // Added through nitro:init, not `nitro.hooks`: a `compiled` key there replaces the Cloudflare
    // preset's own `compiled` hook, which writes wrangler.json (D53).
    'nitro:init'(nitro) {
      // The local e2e build (test/e2e/support/global-setup.ts, D177) imports dependencies from the
      // project's node_modules instead of tracing and copying them into .output: Nitro's tracer
      // resolves every server import uncached, which took most of the build on Windows. That
      // build only runs from this checkout. CI, staging and every other build still trace.
      if (process.env.E2E_UNTRACED) nitro.options.externals = { ...nitro.options.externals, trace: false }
      if (nitro.options.preset.replaceAll('_', '-') === 'cloudflare-module') {
        // Nitro 2 buffers the entire request in its entry, before H3's route-level size checks.
        // Wrap that entry, preserving all its other handlers and generated Wrangler bindings.
        nitro.options.alias['#nitro-cloudflare-entry'] = nitro.options.entry
        nitro.options.entry = fileURLToPath(new URL('./server/cloudflare-entry.ts', import.meta.url))
      }
      nitro.hooks.hook('compiled', () => {
        if (nitro.options.preset.startsWith('node')) copyLibsqlNativeBinary(nitro.options.output.serverDir)
      })
    },
    // Our error handler answers /api/** in the API's error format; Nuxt's own handler (set before
    // this hook runs) stays next in line for pages. Nitro tries handlers in order.
    // Each server feature owns its tables in server/features/<feature>/<feature>.schema.ts
    // (docs/server/architecture.md → Features), registered here.
    'hub:db:schema:extend'({ paths }) {
      const featuresDir = fileURLToPath(new URL('./server/features', import.meta.url))
      for (const feature of readdirSync(featuresDir)) {
        const schema = join(featuresDir, feature, `${feature}.schema.ts`)
        // Forward slashes: NuxtHub writes these paths into a generated import (like the error handler).
        if (existsSync(schema)) paths.push(schema.replaceAll('\\', '/'))
      }
    },
    // NuxtHub declares 'hub:db:schema' for the app and Nitro type projects only. The node project
    // reaches the server utils through Nitro's auto-import types, so it needs the declaration too.
    'prepare:types'({ nodeReferences }) {
      nodeReferences.push({ path: 'hub/db/schema.d.ts' })
    },
    'nitro:config'(nitroConfig) {
      const nuxtHandlers = [nitroConfig.errorHandler ?? []].flat()
      // Forward slashes: Nitro writes this path into a generated import (Windows backslashes break it).
      const apiHandler = fileURLToPath(new URL('./server/error-handler.ts', import.meta.url)).replaceAll('\\', '/')
      nitroConfig.errorHandler = [apiHandler, ...nuxtHandlers]
    },
  },
  eslint: {
    config: {
      stylistic: true,
      formatters: true,
    },
  },
  icon: {
    // With ssr: false, @nuxt/icon defaults to fetching from api.iconify.design at runtime.
    // Bundle the icons we use into the client build instead and never fetch.
    provider: 'none',
    clientBundle: {
      // Nuxt UI adds its own icons (chevrons, close, loading, ...) through the icon:clientBundleIcons hook.
      // Icon names must be literal strings ('i-lucide-tags') to be found; built names aren't.
      scan: {
        // .ts is excluded by default, but navigation.ts, useMutation.ts, ... hold icon names.
        // The phone countries' flags are named in the shared contract (D127).
        globInclude: ['app/**/*.{vue,ts}', 'shared/contracts/phone.ts'],
        globExclude: ['app/generated/**', 'node_modules', '.*'],
      },
    },
  },
})
