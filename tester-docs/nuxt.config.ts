/**
 * Tester docs (D295): how the app works, for the team that tests it. A Nuxt layer that the root
 * `nuxt.config.ts` extends only for the dev server, the e2e build and staging, never for a
 * `--envName prod` build, so production has no `/docs` page, no content and no Nuxt Content.
 *
 * Pages render in the browser only, like the admin (`ssr: false`): Nuxt Content then answers every
 * query in the browser from the collection's SQL dump (WebAssembly SQLite, which the `/docs` CSP
 * allows), and the Worker never queries or writes D1 for these pages.
 */
export default defineNuxtConfig({
  modules: ['@nuxt/content'],
  content: {
    // Its own file, not NuxtHub's app database (which Content would otherwise reuse). Only a direct
    // call to `/__nuxt_content/docs/query` reads it: these pages query in the browser. On Cloudflare,
    // Content replaces it with the D1 binding `DB` and creates its `_content_*` tables there on
    // such a call, staging only.
    database: { type: 'sqlite', filename: '.data/content/runtime.sqlite' },
    // The build reads the Markdown into Node's own `node:sqlite` (Node 24), not `better-sqlite3`.
    experimental: { sqliteConnector: 'native' },
  },
  routeRules: {
    '/docs': { ssr: false },
    '/docs/**': { ssr: false },
  },
})
