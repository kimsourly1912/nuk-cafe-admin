import { fileURLToPath } from 'node:url'
import { loadNuxtConfig } from 'nuxt/kit'
import { describe, expect, it } from 'vitest'

/**
 * Each deployed Worker runs beside its own D1 database (D308). Losing the region breaks nothing
 * visibly, it only makes every request slow, so the pair is pinned here: moving a database means
 * changing its id and region together, in `nuxt.config.ts` and in this list.
 */
const rootDir = fileURLToPath(new URL('../..', import.meta.url))

interface WorkerSettings {
  placement?: unknown
  assets?: { run_worker_first?: unknown }
}

describe('Worker placement', () => {
  it.each([
    { envName: 'staging', databaseId: '33752107-bc40-4c31-8ff0-d3c50dc6a3a2', region: 'aws:ap-southeast-1' },
    { envName: 'prod', databaseId: '755fb73c-36fc-4fb3-885a-9ea25117f019', region: 'aws:ap-southeast-1' },
  ])('runs the $envName Worker beside its database, and static assets near the visitor', async ({ envName, databaseId, region }) => {
    const config = await loadNuxtConfig({ cwd: rootDir, envName })
    const wrangler = config.nitro.cloudflare?.wrangler as WorkerSettings | undefined
    // NuxtHub adds `hub` without typing it on Nuxt's options.
    const { hub } = config as unknown as { hub?: { db?: { connection?: { databaseId?: string } } } }

    expect(hub?.db?.connection?.databaseId).toBe(databaseId)
    expect(wrangler?.placement).toEqual({ region })
    // Set, it would send asset requests to the placed Worker, far from the visitor.
    expect(wrangler?.assets?.run_worker_first).toBeUndefined()
  }, 60_000)
})
