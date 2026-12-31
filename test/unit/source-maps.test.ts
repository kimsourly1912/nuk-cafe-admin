import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadNuxtConfig } from 'nuxt/kit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { trackingOrigin } from '#shared/error-tracking/dsn'
import { publicSourceMaps } from '../../scripts/check-release.mjs'
import { collectSourceMaps } from '../../scripts/upload-source-maps.mjs'

/** Source maps for Sentry (D331): sent under the names the reports use, never among the public files. */

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'source-maps-test-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

function write(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, '.output', name)), { recursive: true })
    writeFileSync(join(folder, '.output', name), text)
  }
}

it('collects each script beside its map, and the build ID as the release', () => {
  write({
    'public/_nuxt/a.js': 'a', 'public/_nuxt/style.css': 'c', 'public/_nuxt/builds/latest.json': '{"id":"build-1"}',
    'source-maps/_nuxt/a.js.map': '{}', 'server/index.mjs': 's', 'server/index.mjs.map': '{}', 'server/wrangler.json': '{}', 'server/chunks/_/b.mjs': 'b',
  })
  expect(collectSourceMaps(join(folder, '.output'), join(folder, 'out'))).toBe('build-1')
  const files = readdirSync(join(folder, 'out'), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  expect(files.map(entry => entry.name).sort()).toEqual(['a.js', 'a.js.map', 'b.mjs', 'index.mjs', 'index.mjs.map'])
})

it('the release check refuses a build with a map among its public files', () => {
  write({ 'public/_nuxt/a.js': 'a' })
  expect(publicSourceMaps(folder)).toEqual([])
  write({ 'public/_nuxt/a.js.map': '{}' })
  expect(publicSourceMaps(folder)).toEqual(['1 source maps are among the public files, e.g. _nuxt/a.js.map'])
})

describe.each([['staging', 'staging'], ['prod', 'production']])('the %s build', (envName, environment) => {
  it('names its environment and makes browser maps only with a DSN, without a link to them', async () => {
    const { runtimeConfig, nitro, sourcemap } = await loadNuxtConfig({ cwd: fileURLToPath(new URL('../..', import.meta.url)), envName })
    const dsn = (nitro.cloudflare!.wrangler!.vars as Record<string, string>).NUXT_PUBLIC_SENTRY_DSN
    expect(runtimeConfig.public.sentry).toEqual({ dsn: '', environment })
    expect(sourcemap).toEqual({ server: true, client: dsn ? 'hidden' : false })
    expect(trackingOrigin(dsn)).toBe('https://o4512695882088449.ingest.us.sentry.io')
  }, 60_000)
})

it.each([['the dev server', 'development'], ['a plain build, which the e2e suite runs', 'production']])('%s has no DSN', async (_name, envName) => {
  const { runtimeConfig, nitro, sourcemap } = await loadNuxtConfig({ cwd: fileURLToPath(new URL('../..', import.meta.url)), envName })
  expect(runtimeConfig.public.sentry).toEqual({ dsn: '', environment: 'local' })
  expect(JSON.stringify([nitro, sourcemap])).not.toContain('sentry.io')
}, 60_000)
