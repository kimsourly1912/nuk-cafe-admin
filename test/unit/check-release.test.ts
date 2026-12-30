import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadNuxtConfig } from 'nuxt/kit'
import { describe, expect, it } from 'vitest'
import { ACCOUNT_RATE_LIMIT_RULES, accountRateLimit, RATE_LIMIT_RULES, rateLimitRule } from '#server/utils/rate-limit'
import { COST_GROUPS } from '#server/utils/cost-groups'
import { builtSecrets, limitNames, wranglerProblems } from '../../scripts/check-release.mjs'

/** The check a deploy runs on its build (D327), here on the settings the build is made from. */
const rootDir = fileURLToPath(new URL('../..', import.meta.url))
const limits = limitNames(readFileSync(new URL('../../server/utils/rate-limit.ts', import.meta.url), 'utf8')) as string[]

interface Wrangler {
  workers_dev?: boolean
  preview_urls?: boolean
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
    d1_databases: [{ binding: 'DB', database_id: hub.db.connection.databaseId }],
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
      for (const part of ['Worker name', 'Routes', 'Site address', 'D1 databases', 'R2 buckets', 'counts in namespace']) {
        expect(wrong.some(problem => problem.includes(part)), part).toBe(true)
      }
    }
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
    ['two limits in one namespace', { ratelimits: staging.ratelimits.map(limit => ({ ...limit, namespace_id: '1001' })) }, 'share a namespace'],
  ])('refuses %s', (_, change, part) => {
    const found = problems({ ...staging, ...change })
    expect(found).toHaveLength(1)
    expect(found[0]).toContain(part)
  })

  it('refuses a built file that holds a secret, and names it without its value', () => {
    expect(builtSecrets('{betterAuthSecret:"",qrSecret:\'\',googleAuth:{clientId:"",clientSecret:""}}')).toEqual([])
    expect(builtSecrets('{betterAuthSecret:"abc",googleAuth:{"clientSecret": "def"}}')).toEqual(['betterAuthSecret', 'clientSecret'])
  })
})
