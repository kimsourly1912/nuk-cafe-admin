// Is the build in `.output` the right one for this environment? The CI workflow asks before it keeps a
// build and again before it deploys one (D327): node scripts/check-release.mjs <staging|production>
// The values are written here a second time on purpose, not read from nuxt.config.ts: a slip there
// must not pass its own check. Moving a database, bucket or region means changing both.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENVIRONMENTS = {
  staging: {
    worker: 'nuk-cafe-staging',
    domain: 'staging.angder.app',
    database: '33752107-bc40-4c31-8ff0-d3c50dc6a3a2',
    bucket: 'nuk-cafe-staging-media',
    region: 'aws:ap-southeast-1',
    /** Rate-limit namespaces start with this digit: an environment never counts in the other's. */
    limits: '1',
  },
  production: {
    worker: 'nuk-cafe-production',
    domain: 'angder.app',
    database: '755fb73c-36fc-4fb3-885a-9ea25117f019',
    bucket: 'nuk-cafe-production-media',
    region: 'aws:ap-southeast-1',
    limits: '2',
  },
}

/** Every limit `server/utils/rate-limit.ts` names, from its source: Node can't resolve its `#server` imports. */
export function limitNames(source) {
  return [...new Set([...source.matchAll(/'(RATE_LIMIT_[A-Z_]+)'/g)].map(match => match[1]))].sort()
}

/** What is wrong with a built `wrangler.json` for this environment; empty when nothing is. */
export function wranglerProblems(options) {
  const { config, environment, limits } = options
  const expected = ENVIRONMENTS[environment]
  const problems = []
  const same = (what, actual, wanted) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) problems.push(`${what} is ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`)
  }
  same('Worker name', config.name, expected.worker)
  same('Routes', config.routes, [{ pattern: expected.domain, custom_domain: true }])
  same('Site address', config.vars?.NUXT_PUBLIC_SITE_URL, `https://${expected.domain}`)
  same('Region', config.placement, { region: expected.region })
  same('workers_dev', config.workers_dev, false)
  same('preview_urls', config.preview_urls, false)
  same('D1 databases', config.d1_databases?.map(one => [one.binding, one.database_id]), [['DB', expected.database]])
  same('R2 buckets', config.r2_buckets?.map(one => [one.binding, one.bucket_name]), [['BLOB', expected.bucket]])

  const built = config.ratelimits ?? []
  if (!limits.length) problems.push('Found no limit names in server/utils/rate-limit.ts')
  for (const name of limits) {
    if (!built.some(limit => limit.name === name)) problems.push(`Rate limit ${name} is missing`)
  }
  for (const { name, namespace_id: id, simple } of built) {
    if (!String(id).startsWith(expected.limits)) problems.push(`Rate limit ${name} counts in namespace ${id}, not one of ${environment}'s (${expected.limits}…)`)
    if (!(simple?.limit > 0) || ![10, 60].includes(simple.period)) problems.push(`Rate limit ${name} has no valid limit and period`)
  }
  if (new Set(built.map(limit => limit.namespace_id)).size !== built.length) problems.push('Two rate limits share a namespace')
  return problems
}

/**
 * Secrets of the app's runtime config that a built file holds. They are Worker secrets, empty in a build;
 * but a module can copy one from the build's own environment. Names only, never the value.
 */
export function builtSecrets(code) {
  return [...new Set([...code.matchAll(/["']?\b(betterAuthSecret|qrSecret|clientSecret|webhookSecret|botToken|encryptionKey)["']?\s*:\s*(["'`])(?!\2)/g)].map(match => match[1]))]
}

/** The browser's source maps go to Sentry (D330), never to visitors. */
export function publicSourceMaps(root) {
  const maps = readdirSync(join(root, '.output/public'), { recursive: true }).filter(name => name.endsWith('.map'))
  return maps.length ? [`${maps.length} source maps are among the public files, e.g. ${maps[0]}`] : []
}

export function checkRelease(options) {
  const { root, environment } = options
  const server = join(root, '.output/server')
  const problems = wranglerProblems({
    environment,
    config: JSON.parse(readFileSync(join(server, 'wrangler.json'), 'utf8')),
    limits: limitNames(readFileSync(join(root, 'server/utils/rate-limit.ts'), 'utf8')),
  })
  for (const file of readdirSync(server, { recursive: true }).filter(name => name.endsWith('.mjs'))) {
    for (const name of builtSecrets(readFileSync(join(server, file), 'utf8'))) problems.push(`${file} holds a value for ${name}`)
  }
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
