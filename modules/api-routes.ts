import { fileURLToPath } from 'node:url'
import type { AnyContractRouter } from '@orpc/contract'
import { isContractProcedure } from '@orpc/contract'
import { addVitePlugin, defineNuxtModule } from 'nuxt/kit'
import type { Plugin } from 'vite'
import { runnerImport } from 'vite'

/**
 * The only part of the API contract the browser gets (D309): each endpoint's method, path and
 * whether it takes an idempotency key, as `virtual:api-routes`. It is made from `apiContract` when
 * Vite loads it, so nothing is written by hand and nothing can go stale. The contract itself holds
 * every endpoint's Valibot rules (and the phone library behind them); a client build that contains
 * it fails.
 *
 * oRPC's `minifyContractRouter` is not used: it keeps each route's summary, description and tags,
 * over 3 times the size of this list.
 */
const CONTRACT = fileURLToPath(new URL('../shared/contracts/api.ts', import.meta.url)).replaceAll('\\', '/')
/** Behind it, libphonenumber-js and its data: for the pages that need them, never for every page. */
const PHONE = fileURLToPath(new URL('../shared/contracts/phone.ts', import.meta.url)).replaceAll('\\', '/')
/** The pages a customer opens on a phone, with their layout, and the counter's queue (D313). */
const CUSTOMER_PAGES = /\/app\/(pages\/c\/\[slug\]\/(index|checkout|orders\/[^/]+|counter\/\[branchId\]\/index)\.vue|pages\/table\/[^/]+\.vue|layouts\/shop\.vue)$/
const ID = 'virtual:api-routes'
const RESOLVED = `\0${ID}`

/** `virtual:api-routes` (typed in app/types/api-routes.d.ts): nested by name, a list per endpoint. */
function routesOf(router: AnyContractRouter, name: string): unknown {
  if (isContractProcedure(router)) {
    const { route: { method, path }, meta } = router['~orpc']
    if (!method || !path) throw new Error(`apiContract.${name} needs a method and a path.`)
    return meta.requiresIdempotencyKey === true ? [method, path, 1] : [method, path]
  }
  return Object.fromEntries(Object.entries(router).map(([key, value]) => [key, routesOf(value as AnyContractRouter, name ? `${name}.${key}` : key)]))
}

export function apiRoutesPlugin(): Plugin {
  return {
    name: 'api-routes',
    resolveId: id => id === ID ? RESOLVED : undefined,
    async load(id) {
      if (id !== RESOLVED) return
      const { module, dependencies } = await runnerImport<typeof import('../shared/contracts/api')>(CONTRACT, { configFile: false, logLevel: 'error' })
      // In `pnpm dev`, a changed contract file makes the list again.
      for (const file of [CONTRACT, ...dependencies]) this.addWatchFile(file)
      return `export default ${JSON.stringify(routesOf(module.apiContract, ''))}`
    },
    generateBundle(_options, bundle) {
      if (this.environment.name !== 'client') return
      const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
      for (const chunk of chunks) {
        if (chunk.moduleIds.includes(CONTRACT)) {
          this.error(`${chunk.fileName} contains shared/contracts/api.ts, the whole API contract (D309). In app code, \`import type\` from it, or import a single schema from its own contract file.`)
        }
      }
      // What every page loads (the entry) and what the customer's pages load: each with its static
      // imports, all of which the browser downloads.
      const loaded = new Set(chunks.filter(chunk => chunk.isEntry || CUSTOMER_PAGES.test(chunk.facadeModuleId?.replaceAll('\\', '/').replace(/\?.*/, '') ?? '')))
      for (const chunk of loaded) {
        for (const other of chunks) if (chunk.imports.includes(other.fileName)) loaded.add(other)
      }
      for (const chunk of loaded) {
        if (chunk.moduleIds.includes(PHONE)) {
          this.error(`${chunk.fileName}, which every page, a customer's page or the counter's queue loads, contains shared/contracts/phone.ts and libphonenumber-js (D309). Something there imports a value from a contract file that leads to it: take it from a file without schemas, as shared/contracts/order-values.ts.`)
        }
      }
    },
  }
}

export default defineNuxtModule({
  meta: { name: 'api-routes' },
  setup() {
    addVitePlugin(apiRoutesPlugin())
  },
})
