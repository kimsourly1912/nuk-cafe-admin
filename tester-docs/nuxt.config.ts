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
    // Code in flow pages (D303): coloured for light and dark, in the languages the pages quote.
    // Shiki runs at build time; the page receives coloured HTML, no highlighter in the browser.
    build: {
      markdown: {
        highlight: {
          // All three keys: Nuxt UI adds its own `light` theme otherwise, which wins on the light page.
          theme: { default: 'github-light', light: 'github-light', dark: 'github-dark' },
          langs: ['ts', 'vue', 'js', 'json', 'sql', 'bash', 'yaml', 'diff'],
        },
      },
    },
  },
  routeRules: {
    '/docs': { ssr: false },
    '/docs/**': { ssr: false },
  },
  // The root build bundles only icons named in `app/**` (provider 'none'). The docs components'
  // own icons are added here, so they exist wherever the docs do and nowhere else.
  icon: {
    clientBundle: {
      icons: [
        'lucide:maximize', 'lucide:zoom-in', 'lucide:zoom-out', 'lucide:book-open-text',
        // The flow map's columns and its step panel (D304).
        'lucide:user', 'lucide:smartphone', 'lucide:server', 'lucide:database', 'lucide:cloud', 'lucide:arrow-left', 'lucide:arrow-right',
        // The code blocks: the header's file type and the format button (DocsPre).
        'vscode-icons:file-type-typescript', 'vscode-icons:file-type-vue', 'vscode-icons:file-type-js',
        'vscode-icons:file-type-json', 'vscode-icons:file-type-sql', 'lucide:file-code', 'lucide:wrap-text', 'lucide:text',
        // Icons the app names today. Listed here too, so the frozen pages keep them if the app stops (D320).
        'lucide:boxes', 'lucide:coffee', 'lucide:copy', 'lucide:folder', 'lucide:house', 'lucide:layers', 'lucide:layout-grid',
        'lucide:lightbulb', 'lucide:list-checks', 'lucide:map', 'lucide:presentation', 'lucide:settings', 'lucide:shield',
        'lucide:shopping-bag', 'lucide:store', 'lucide:triangle-alert', 'lucide:x',
      ],
    },
  },
})
