// Is the build in `.output` the right one for this environment? The CI workflow asks before it keeps a
// build and again before it deploys one (D327): node scripts/check-release.mjs <staging|production>
// The values are written here a second time on purpose, not read from nuxt.config.ts: a slip there
// must not pass its own check. Moving a database, bucket or region, or changing a limit,
// means changing both.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ENVIRONMENTS = {
  staging: {
    worker: 'nuk-cafe-staging',
    domain: 'staging.angder.app',
    database: '33752107-bc40-4c31-8ff0-d3c50dc6a3a2',
    bucket: 'nuk-cafe-staging-media',
    region: 'aws:ap-southeast-1',
    humanCheckKey: '0x4AAAAAAFm5caeAd9ORYnJa',
  },
  production: {
    worker: 'nuk-cafe-production',
    domain: 'angder.app',
    database: '755fb73c-36fc-4fb3-885a-9ea25117f019',
    bucket: 'nuk-cafe-production-media',
    region: 'aws:ap-southeast-1',
    humanCheckKey: '0x4AAAAAAFm5duhYy7YUelxB',
  },
}

/**
 * Every setting a built `wrangler.json` may have. Any other is refused (`build` too, which runs a
 * command): a new setting is checked here before it is used.
 */
const WRANGLER_KEYS = [
  'name', 'main', 'assets', 'routes', 'workers_dev', 'preview_urls', 'placement', 'limits', 'vars', 'triggers',
  'compatibility_date', 'compatibility_flags', 'observability', 'd1_databases', 'r2_buckets', 'send_email', 'ratelimits',
]

/** Where the build puts its files, seen from `.output/server`: Nitro's and NuxtHub's own places. */
const MAIN = 'index.mjs'
const ASSETS = { binding: 'ASSETS', directory: '../public' }
const MIGRATIONS = { migrations_table: '_hub_migrations', migrations_dir: 'db/migrations/sqlite/' }

/** The most CPU time one request or scheduled run may use (D329). */
const CPU_MS = 10_000

/** Every rate limit: its namespace in each environment, which never counts in the other's, and its value per period in seconds. */
const RATE_LIMITS = {
  RATE_LIMIT_QUOTE: { staging: '1001', production: '2001', limit: 120, period: 60 },
  RATE_LIMIT_PUBLIC: { staging: '1002', production: '2002', limit: 600, period: 60 },
  RATE_LIMIT_ORDERS: { staging: '1003', production: '2003', limit: 20, period: 60 },
  RATE_LIMIT_ACCOUNT: { staging: '1004', production: '2004', limit: 3, period: 60 },
  RATE_LIMIT_CLIENT_ERRORS: { staging: '1005', production: '2005', limit: 60, period: 60 },
  RATE_LIMIT_GUESTS: { staging: '1006', production: '2006', limit: 30, period: 60 },
  RATE_LIMIT_PAGES: { staging: '1007', production: '2007', limit: 300, period: 60 },
  RATE_LIMIT_MEDIA: { staging: '1008', production: '2008', limit: 6000, period: 60 },
  RATE_LIMIT_MY_ORDERS: { staging: '1009', production: '2009', limit: 60, period: 60 },
  RATE_LIMIT_COUNTER: { staging: '1010', production: '2010', limit: 600, period: 60 },
  RATE_LIMIT_REPORTS: { staging: '1011', production: '2011', limit: 120, period: 60 },
  RATE_LIMIT_CONSOLE: { staging: '1012', production: '2012', limit: 60, period: 60 },
  RATE_LIMIT_ACCOUNT_REQUESTS: { staging: '1013', production: '2013', limit: 300, period: 60 },
  RATE_LIMIT_UPLOADS: { staging: '1014', production: '2014', limit: 30, period: 60 },
  RATE_LIMIT_MESSAGES: { staging: '1015', production: '2015', limit: 30, period: 60 },
  RATE_LIMIT_SESSION: { staging: '1016', production: '2016', limit: 600, period: 60 },
}

/** On in both environments: the human check, on the server and on the page, and Google sign-in (D336). */
const ALWAYS_ON = {
  'Human check (server)': 'humanCheck.enabled',
  'Human check (page)': 'public.humanCheck.enabled',
  'Google sign-in': 'public.googleAuth.enabled',
}

/** Off in production, on in staging on purpose (nuxt.config.ts → `$env`). */
const OFF_IN_PRODUCTION = {
  'Sample data': 'public.sampleData.enabled',
  'Studio': 'public.studio',
  'Menu Studio': 'public.menuStudio',
  'Explore': 'public.explore',
  'Shop designer scenes': 'public.shopDesignerScenes',
  'AI assistant': 'ai.enabled',
}

/** Every limit `server/utils/rate-limit.ts` names, from its source: Node can't resolve its `#server` imports. */
export function limitNames(source) {
  return [...new Set([...source.matchAll(/'(RATE_LIMIT_[A-Z_]+)'/g)].map(match => match[1]))].sort()
}

/** The same settings in the order of their names, to compare all of them. */
const sorted = (settings = {}) => Object.fromEntries(Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1)))

/** What is wrong with a built `wrangler.json` for this environment; empty when nothing is. */
export function wranglerProblems(options) {
  const { config, environment, limits } = options
  const expected = ENVIRONMENTS[environment]
  const problems = []
  const same = (what, actual, wanted) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) problems.push(`${what} is ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`)
  }
  for (const key of Object.keys(config)) {
    if (!WRANGLER_KEYS.includes(key)) problems.push(`Wrangler setting ${key} is not in this check's list`)
  }
  same('Worker name', config.name, expected.worker)
  same('Worker file', config.main, MAIN)
  same('Public files', sorted(config.assets), sorted(ASSETS))
  same('Routes', config.routes, [{ pattern: expected.domain, custom_domain: true }])
  same('Site address', config.vars?.NUXT_PUBLIC_SITE_URL, `https://${expected.domain}`)
  same('Region', config.placement, { region: expected.region })
  same('workers_dev', config.workers_dev, false)
  same('preview_urls', config.preview_urls, false)
  same('D1 databases', config.d1_databases?.map(sorted), [sorted({ binding: 'DB', database_id: expected.database, ...MIGRATIONS })])
  same('R2 buckets', config.r2_buckets?.map(sorted), [sorted({ binding: 'BLOB', bucket_name: expected.bucket })])

  same('CPU and other Worker limits', config.limits, { cpu_ms: CPU_MS })

  const built = config.ratelimits ?? []
  if (!limits.length) problems.push('Found no limit names in server/utils/rate-limit.ts')
  for (const name of limits) {
    if (!Object.hasOwn(RATE_LIMITS, name)) problems.push(`Rate limit ${name} is used by the app but not in this check's list`)
  }
  for (const [name, { [environment]: id, limit, period }] of Object.entries(RATE_LIMITS)) {
    const found = built.filter(one => one.name === name)
    if (found.length === 1) same(`Rate limit ${name}`, [found[0].namespace_id, found[0].simple?.limit, found[0].simple?.period], [id, limit, period])
    else problems.push(`Rate limit ${name} is ${found.length ? 'there more than once' : 'missing'}`)
  }
  for (const { name } of built) {
    if (!Object.hasOwn(RATE_LIMITS, name)) problems.push(`Rate limit ${name} is not in this check's list`)
  }
  return problems
}

/** The value of a literal: text, numbers, true and false (minified: `!0`, `!1`), lists and objects of them. Anything else throws. */
function literalValue(node) {
  if (ts.isParenthesizedExpression(node)) return literalValue(node.expression)
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (node.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isVoidExpression(node)) return void literalValue(node.expression)
  if (ts.isPrefixUnaryExpression(node)) {
    const value = literalValue(node.operand)
    if (node.operator === ts.SyntaxKind.ExclamationToken) return !value
    if (node.operator === ts.SyntaxKind.MinusToken) return -value
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literalValue)
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(node.properties.map((property) => {
      if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) throw new Error('Not a plain setting')
      return [property.name.text, literalValue(property.initializer)]
    }))
  }
  throw new Error('Not a plain value')
}

/**
 * The runtime config a built file starts with, or `undefined` when it has none or one that isn't only
 * plain values. Parsed, never run: the check must not start the code it judges.
 */
export function builtRuntimeConfig(code) {
  const start = code.search(/\{\s*"?app"?:\s*\{\s*"?baseURL"?:/)
  if (start < 0) return undefined
  let depth = 0
  for (const token of code.slice(start).matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|[{}]/g)) {
    if (token[0] === '{') depth++
    else if (token[0] === '}') depth--
    if (depth === 0) {
      const { statements, parseDiagnostics } = ts.createSourceFile('config.js', `(${code.slice(start, start + token.index + 1)})`, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
      if (parseDiagnostics.length || statements.length !== 1 || !ts.isExpressionStatement(statements[0])) return undefined
      try {
        return literalValue(statements[0].expression)
      }
      catch {
        return undefined
      }
    }
  }
  return undefined
}

/**
 * What is wrong with the features this build turns on or off. The Worker's variables win over the
 * built config, as in Nitro. Names the setting and never prints its value.
 */
export function featureProblems(options) {
  const { config, vars = {}, environment } = options
  const valueOf = (path) => {
    const name = path.replaceAll(/[A-Z]/g, letter => `_${letter}`).replaceAll('.', '_').toUpperCase()
    return vars[`NITRO_${name}`] ?? vars[`NUXT_${name}`] ?? path.split('.').reduce((value, key) => value?.[key], config)
  }
  const problems = []
  for (const [feature, path] of Object.entries(ALWAYS_ON)) {
    if (String(valueOf(path)) !== 'true') problems.push(`${feature} is not on (${path})`)
  }
  if (valueOf('public.humanCheck.siteKey') !== ENVIRONMENTS[environment].humanCheckKey) problems.push(`Human check has another site key than ${environment}'s (public.humanCheck.siteKey)`)
  if (environment === 'production') {
    for (const [feature, path] of Object.entries(OFF_IN_PRODUCTION)) {
      if (String(valueOf(path)) !== 'false') problems.push(`${feature} is not off (${path})`)
    }
  }
  return problems
}

/**
 * Secrets of the app's runtime config that a built file holds. They are Worker secrets, empty in a build;
 * but a module can copy one from the build's own environment. Names only, never the value.
 */
export function builtSecrets(code) {
  return [...new Set([...code.matchAll(/["']?\b(betterAuthSecret|qrSecret|clientSecret|webhookSecret|botToken|encryptionKey)["']?\s*:\s*(["'`])(?!\2)/g)].map(match => match[1]))]
}

/** The browser's source maps go to Sentry (D331), never to visitors. */
export function publicSourceMaps(root) {
  const maps = readdirSync(join(root, '.output/public'), { recursive: true }).filter(name => name.endsWith('.map'))
  return maps.length ? [`${maps.length} source maps are among the public files, e.g. ${maps[0]}`] : []
}

export function checkRelease(options) {
  const { root, environment } = options
  const server = join(root, '.output/server')
  const wrangler = JSON.parse(readFileSync(join(server, 'wrangler.json'), 'utf8'))
  const problems = wranglerProblems({
    environment,
    config: wrangler,
    limits: limitNames(readFileSync(join(root, 'server/utils/rate-limit.ts'), 'utf8')),
  })
  let config
  for (const file of readdirSync(server, { recursive: true }).filter(name => name.endsWith('.mjs'))) {
    const code = readFileSync(join(server, file), 'utf8')
    for (const name of builtSecrets(code)) problems.push(`${file} holds a value for ${name}`)
    config ??= builtRuntimeConfig(code)
  }
  if (config) problems.push(...featureProblems({ config, vars: wrangler.vars, environment }))
  else problems.push('Found no runtime config in the build')
  return [...problems, ...publicSourceMaps(root)]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const environment = process.argv[2]
  if (!Object.hasOwn(ENVIRONMENTS, environment ?? '')) {
    console.error('Usage: node scripts/check-release.mjs <staging|production>')
    process.exit(2)
  }
  const problems = checkRelease({ root: fileURLToPath(new URL('..', import.meta.url)), environment })
  for (const problem of problems) console.error(`::error::${problem}`)
  if (problems.length) process.exit(1)
  console.log(`The build in .output is ${environment}'s.`)
}
