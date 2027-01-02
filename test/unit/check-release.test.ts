import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadNuxtConfig } from 'nuxt/kit'
import { describe, expect, it, vi } from 'vitest'
import { ACCOUNT_RATE_LIMIT_RULES, accountRateLimit, RATE_LIMIT_RULES, rateLimitRule } from '#server/utils/rate-limit'
import { COST_GROUPS } from '#server/utils/cost-groups'
import { builtRuntimeConfig, builtSecrets, featureProblems, limitNames, wranglerProblems } from '../../scripts/check-release.mjs'

/** The check a deploy runs on its build (D327), here on the settings the build is made from. */
const rootDir = fileURLToPath(new URL('../..', import.meta.url))
const limits = limitNames(readFileSync(new URL('../../server/utils/rate-limit.ts', import.meta.url), 'utf8')) as string[]

interface Wrangler {
  workers_dev?: boolean
  preview_urls?: boolean
  limits?: { cpu_ms?: number, subrequests?: number }
  placement?: { region: string }
  ratelimits: { name: string, namespace_id: string, simple: { limit: number, period: number } }[]
  [key: string]: unknown
}

/** What the build writes to `wrangler.json`: our settings, plus the bindings NuxtHub adds. */
async function built(envName: string): Promise<Wrangler> {
  const config = await loadNuxtConfig({ cwd: rootDir, envName })
  const { hub } = config as unknown as { hub: { db: { connection: { databaseId: string } }, blob: { bucketName: string } } }
  return {
    ...config.nitro.cloudflare?.wrangler as unknown as Wrangler,
    main: 'index.mjs',
    assets: { binding: 'ASSETS', directory: '../public' },
    d1_databases: [{ binding: 'DB', database_id: hub.db.connection.databaseId, migrations_table: '_hub_migrations', migrations_dir: 'db/migrations/sqlite/' }],
    r2_buckets: [{ binding: 'BLOB', bucket_name: hub.blob.bucketName }],
  }
}

const staging = await built('staging')
const production = await built('prod')
const problems = (config: Wrangler, environment = 'staging') => wranglerProblems({ config, environment, limits }) as string[]

describe('the release check (D327)', () => {
  it('passes each environment\'s own settings and refuses the other\'s', () => {
    expect(problems(staging)).toEqual([])
    expect(problems(production, 'production')).toEqual([])
    for (const wrong of [problems(production), problems(staging, 'production')]) {
      for (const part of ['Worker name', 'Routes', 'Site address', 'D1 databases', 'R2 buckets', 'Rate limit RATE_LIMIT_QUOTE is ["']) {
        expect(wrong.some(problem => problem.includes(part)), part).toBe(true)
      }
    }
  })

  it('refuses a setting it does not know, and a command to run', () => {
    expect(problems({ ...staging, build: { command: 'node anything.mjs' } })).toEqual(['Wrangler setting build is not in this check\'s list'])
    expect(problems({ ...staging, services: [], env: {} })).toEqual(['Wrangler setting services is not in this check\'s list', 'Wrangler setting env is not in this check\'s list'])
  })

  it.each<[string, Partial<Wrangler>]>([
    ['another Worker file', { main: '../other.mjs' }],
    ['no Worker file', { main: undefined }],
    ['other public files', { assets: { binding: 'ASSETS', directory: '../..' } }],
    ['one more assets setting', { assets: { binding: 'ASSETS', directory: '../public', run_worker_first: true } }],
    ['another migrations folder', { d1_databases: [{ ...(staging.d1_databases as object[])[0], migrations_dir: '../../other' }] }],
    ['another migrations table', { d1_databases: [{ ...(staging.d1_databases as object[])[0], migrations_table: 'other' }] }],
  ])('refuses %s', (_, change) => {
    expect(problems({ ...staging, ...change })).toHaveLength(1)
  })

  it('finds every limit the rules use', () => {
    const used = new Set([
      ...RATE_LIMIT_RULES.map(rule => rule.binding), rateLimitRule('/sign-in', 'GET')!.binding,
      ...ACCOUNT_RATE_LIMIT_RULES.map(rule => rule.binding),
      ...Object.values(COST_GROUPS).flatMap(group => ['GET', 'POST'].map(method => accountRateLimit(group, '/api/other', method)).filter(name => name !== undefined)),
    ])
    expect(limits).toEqual([...used].sort())
  })

  it.each(limits)('refuses a build without %s', (name) => {
    expect(problems({ ...staging, ratelimits: staging.ratelimits.filter(limit => limit.name !== name) })).toEqual([`Rate limit ${name} is missing`])
  })

  it.each<[string, Partial<Wrangler>, string]>([
    ['another region', { placement: { region: 'aws:us-east-1' } }, 'Region'],
    ['no region', { placement: undefined }, 'Region'],
    ['a workers.dev address', { workers_dev: true }, 'workers_dev'],
    // Cloudflare turns both on when they aren't named.
    ['preview addresses left out', { preview_urls: undefined }, 'preview_urls'],
    ['a second database', { d1_databases: [{ binding: 'DB', database_id: '33752107-bc40-4c31-8ff0-d3c50dc6a3a2' }, { binding: 'OTHER', database_id: 'x' }] }, 'D1 databases'],
    ['no photos bucket', { r2_buckets: [] }, 'R2 buckets'],
    ['no CPU limit', { limits: undefined }, 'CPU'],
    ['another CPU limit', { limits: { cpu_ms: 30_000 } }, 'CPU'],
    ['a limit nobody decided', { limits: { cpu_ms: 10_000, subrequests: 50 } }, 'CPU'],
    ['a rate limit twice', { ratelimits: [...staging.ratelimits, staging.ratelimits[0]!] }, 'there more than once'],
    ['a rate limit it does not know', { ratelimits: [...staging.ratelimits, { name: 'RATE_LIMIT_OTHER', namespace_id: '1099', simple: { limit: 1, period: 60 } }] }, 'RATE_LIMIT_OTHER is not in'],
  ])('refuses %s', (_, change, part) => {
    const found = problems({ ...staging, ...change })
    expect(found).toHaveLength(1)
    expect(found[0]).toContain(part)
  })

  const environments: [string, Wrangler][] = [['staging', staging], ['production', production]]
  it.each(environments)('refuses each of %s\'s rate limits with another value, period or namespace', (environment, config) => {
    const wrong: ((limit: Wrangler['ratelimits'][number]) => Wrangler['ratelimits'][number])[] = [
      limit => ({ ...limit, simple: { ...limit.simple, limit: limit.simple.limit + 1 } }),
      limit => ({ ...limit, simple: { ...limit.simple, period: 10 } }),
      limit => ({ ...limit, namespace_id: String(Number(limit.namespace_id) + 100) }),
      // The other environment's namespace, and another limit's.
      limit => ({ ...limit, namespace_id: limit.namespace_id.replace(/^./, first => (first === '1' ? '2' : '1')) }),
      limit => ({ ...limit, namespace_id: config.ratelimits.find(other => other.name !== limit.name)!.namespace_id }),
    ]
    for (const [index, { name }] of config.ratelimits.entries()) {
      for (const change of wrong) {
        const found = problems({ ...config, ratelimits: config.ratelimits.map((limit, i) => (i === index ? change(limit) : limit)) }, environment)
        expect(found).toEqual([expect.stringContaining(`Rate limit ${name} is [`)])
      }
    }
  })

  it('refuses a limit the app uses that its list does not have', () => {
    expect(wranglerProblems({ config: staging, environment: 'staging', limits: [...limits, 'RATE_LIMIT_NEW'] })).toEqual([expect.stringContaining('RATE_LIMIT_NEW is used by the app')])
  })

  describe('what is on and off', () => {
    const settings = async (envName: string) => {
      const config = await loadNuxtConfig({ cwd: rootDir, envName })
      return { config: config.runtimeConfig as Record<string, unknown>, vars: { ...(config.nitro.cloudflare?.wrangler as unknown as { vars: Record<string, string> }).vars } }
    }
    const ON: [string, string][] = [
      ['NUXT_HUMAN_CHECK_ENABLED', 'humanCheck.enabled'],
      ['NUXT_PUBLIC_HUMAN_CHECK_ENABLED', 'public.humanCheck.enabled'],
      ['NUXT_PUBLIC_GOOGLE_AUTH_ENABLED', 'public.googleAuth.enabled'],
    ]
    const OFF: [string, string][] = [
      ['NUXT_PUBLIC_SAMPLE_DATA_ENABLED', 'public.sampleData.enabled'],
      ['NUXT_PUBLIC_STUDIO', 'public.studio'],
      ['NUXT_PUBLIC_MENU_STUDIO', 'public.menuStudio'],
      ['NUXT_PUBLIC_EXPLORE', 'public.explore'],
      ['NUXT_PUBLIC_SHOP_DESIGNER_SCENES', 'public.shopDesignerScenes'],
      ['NUXT_AI_ENABLED', 'ai.enabled'],
    ]
    /** The config with one setting changed, as a slip in nuxt.config.ts would. */
    function changed(config: Record<string, unknown>, path: string, value: unknown) {
      const copy = structuredClone(config)
      const keys = path.split('.')
      const last = keys.pop()!
      const parent = keys.reduce((at, key) => at[key] as Record<string, unknown>, copy)
      parent[last] = value
      return copy
    }

    it('passes each environment\'s own settings', async () => {
      expect(featureProblems({ ...await settings('staging'), environment: 'staging' })).toEqual([])
      expect(featureProblems({ ...await settings('prod'), environment: 'production' })).toEqual([])
      // Staging has them all on, on purpose.
      const { config, vars } = await settings('staging')
      expect(featureProblems({ config, vars, environment: 'production' })).toEqual(['Human check has another site key than production\'s (public.humanCheck.siteKey)', ...OFF.map(([, path]) => expect.stringContaining(`is not off (${path})`))])
    })

    it.each(['staging', 'production'])('refuses %s without the human check, on the server or on the page, or without Google sign-in', async (environment) => {
      const { config, vars } = await settings(environment === 'production' ? 'prod' : 'staging')
      for (const [name, path] of ON) {
        const wanted = [expect.stringContaining(`is not on (${path})`)]
        expect(featureProblems({ config, vars: { ...vars, [name]: 'false' }, environment })).toEqual(wanted)
        // Not among the variables: the built value counts.
        const { [name]: _, ...others } = vars
        expect(featureProblems({ config, vars: others, environment })).toEqual([])
        expect(featureProblems({ config: changed(config, path, false), vars: others, environment })).toEqual(wanted)
      }
      const key = featureProblems({ config, vars: { ...vars, NUXT_PUBLIC_HUMAN_CHECK_SITE_KEY: 'another-key' }, environment })
      expect(key).toEqual([expect.stringContaining('another site key')])
      expect(key.join()).not.toContain('another-key')
    })

    it.each(OFF)('refuses production with %s on, as a variable or built in', async (name, path) => {
      const { config, vars } = await settings('prod')
      const wanted = [expect.stringContaining(`is not off (${path})`)]
      expect(featureProblems({ config, vars: { ...vars, [name]: 'true' }, environment: 'production' })).toEqual(wanted)
      expect(featureProblems({ config, vars: { ...vars, [name.replace('NUXT_', 'NITRO_')]: 'true' }, environment: 'production' })).toEqual(wanted)
      expect(featureProblems({ config: changed(config, path, true), vars, environment: 'production' })).toEqual(wanted)
      // Never known to be off: a renamed setting must not pass.
      expect(featureProblems({ config: changed(config, path, undefined), vars, environment: 'production' })).toEqual(wanted)
    })

    it('never prints a value', async () => {
      const { config, vars } = await settings('prod')
      const found = featureProblems({ config, vars: Object.fromEntries([...Object.keys(vars), ...OFF.map(([name]) => name)].map(name => [name, 'a-secret-value'])), environment: 'production' })
      expect(found).toHaveLength(ON.length + 1 + OFF.length)
      expect(found.join()).not.toContain('a-secret-value')
    })

    it('reads the runtime config from a built file, minified or not', () => {
      expect(builtRuntimeConfig('const a={b:1};const c={app:{baseURL:"/",note:"a } and a \\" quote"},public:{studio:!1},ai:{enabled:!0}},d={e:{}}')).toEqual({ app: { baseURL: '/', note: 'a } and a " quote' }, public: { studio: false }, ai: { enabled: true } })
      expect(builtRuntimeConfig('const c = {\n"app": {\n"baseURL": "/"\n},\n"ai": {"enabled": false}\n}')).toEqual({ app: { baseURL: '/' }, ai: { enabled: false } })
      expect(builtRuntimeConfig('export const other = {}')).toBeUndefined()
    })

    it('never runs what a built file holds: a config that isn\'t only plain values is not read', () => {
      const ran = vi.fn()
      vi.stubGlobal('ran', ran)
      for (const value of ['ran()', '(()=>{ran()})()', 'this.constructor.constructor("ran()")()', '`${ran()}`', '[...ran()]']) {
        expect(builtRuntimeConfig(`const c={app:{baseURL:"/"},ai:${value}}`), value).toBeUndefined()
      }
      expect(builtRuntimeConfig('const c={app:{baseURL:"/"},get ai(){return ran()}}')).toBeUndefined()
      expect(builtRuntimeConfig('const c={app:{baseURL:"/"},[ran()]:1}')).toBeUndefined()
      expect(ran).not.toHaveBeenCalled()
      vi.unstubAllGlobals()
    })
  })

  it('refuses a built file that holds a secret, and names it without its value', () => {
    expect(builtSecrets('{betterAuthSecret:"",qrSecret:\'\',googleAuth:{clientId:"",clientSecret:""}}')).toEqual([])
    expect(builtSecrets('{betterAuthSecret:"abc",googleAuth:{"clientSecret": "def"}}')).toEqual(['betterAuthSecret', 'clientSecret'])
  })
})
