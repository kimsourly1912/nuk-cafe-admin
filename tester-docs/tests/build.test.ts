import { fileURLToPath } from 'node:url'
import { loadNuxtConfig } from 'nuxt/kit'
import { describe, expect, it } from 'vitest'

/**
 * The tester docs never reach production (D295): the root config extends the layer for the dev
 * server, the plain production build the e2e suite runs, and staging; `--envName prod` must
 * resolve without the layer, Nuxt Content and the `/docs` route rules.
 */
const rootDir = fileURLToPath(new URL('../..', import.meta.url))
const layerDir = fileURLToPath(new URL('..', import.meta.url))

async function resolvedConfig(envName: string) {
  const config = await loadNuxtConfig({ cwd: rootDir, envName })
  const layerRoots = config._layers.map(layer => layer.config.rootDir?.replace(/\/$/, ''))
  return {
    hasLayer: layerRoots.includes(layerDir.replace(/\/$/, '')),
    hasContent: config.modules.some(module => module === '@nuxt/content'),
    docsRules: Object.keys(config.routeRules ?? {}).filter(route => route.startsWith('/docs')),
    // The CSP's WebAssembly exception (Nuxt Content's in-browser SQLite): on the docs only.
    webAssemblyRoutes: Object.entries(config.routeRules ?? {})
      .filter(([, rule]) => String(rule.headers?.['content-security-policy'] ?? '').includes(`'wasm-unsafe-eval'`))
      .map(([route]) => route),
  }
}

describe('tester docs builds', () => {
  it('leaves the layer, Nuxt Content and the /docs rules out of a production build', async () => {
    expect(await resolvedConfig('prod')).toEqual({ hasLayer: false, hasContent: false, docsRules: [], webAssemblyRoutes: [] })
  }, 60_000)

  // `production`: the plain production build the e2e suite serves, with staging's security headers.
  it.each(['staging', 'production'])('includes them in the %s build, WebAssembly allowed on the docs only', async (envName) => {
    expect(await resolvedConfig(envName)).toEqual({ hasLayer: true, hasContent: true, docsRules: ['/docs', '/docs/**'], webAssemblyRoutes: ['/docs', '/docs/**'] })
  }, 60_000)

  it('includes them in the dev server, which sends no security headers', async () => {
    expect(await resolvedConfig('development')).toEqual({ hasLayer: true, hasContent: true, docsRules: ['/docs', '/docs/**'], webAssemblyRoutes: [] })
  }, 60_000)
})
