import { fileURLToPath } from 'node:url'
import { loadNuxtConfig } from 'nuxt/kit'
import { describe, expect, it } from 'vitest'

/**
 * Studio, Menu Studio and the assistant are off in production until they are stable (D324, D345). A deployed Worker's
 * `vars` override the built defaults, so both are read here.
 */
const rootDir = fileURLToPath(new URL('../..', import.meta.url))

async function switchesOf(envName: string) {
  const { runtimeConfig, nitro } = await loadNuxtConfig({ cwd: rootDir, envName })
  const vars = (nitro.cloudflare?.wrangler?.vars ?? {}) as Record<string, string>
  const isOn = (name: string, built: unknown) => (name in vars ? vars[name] === 'true' : built === true)
  return {
    studio: isOn('NUXT_PUBLIC_STUDIO', runtimeConfig.public.studio),
    menuStudio: isOn('NUXT_PUBLIC_MENU_STUDIO', runtimeConfig.public.menuStudio),
    assistant: isOn('NUXT_AI_ENABLED', runtimeConfig.ai.enabled),
    aiVars: Object.keys(vars).filter(name => name.startsWith('NUXT_AI_')).sort(),
  }
}

describe('Studio, Menu Studio and the assistant', () => {
  it('are off in production, with no assistant settings', async () => {
    expect(await switchesOf('prod')).toEqual({ studio: false, menuStudio: false, assistant: false, aiVars: [] })
  }, 60_000)

  it('are on in staging', async () => {
    expect(await switchesOf('staging')).toEqual({ studio: true, menuStudio: true, assistant: true, aiVars: ['NUXT_AI_ENABLED', 'NUXT_AI_MODEL', 'NUXT_AI_PROVIDER'] })
  }, 60_000)

  it('are on in the dev server, and off in any build that doesn\'t say so', async () => {
    expect(await switchesOf('development')).toMatchObject({ studio: true, menuStudio: true, assistant: true })
    expect(await switchesOf('production')).toMatchObject({ studio: false, menuStudio: false, assistant: false })
  }, 60_000)
})
