// @ts-check
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import withNuxt from './.nuxt/eslint.config.mjs'

// Feature boundaries (see AGENTS.md, "Feature architecture"; why: docs/decisions.md D8):
// - Anything outside a feature imports it only via its public API: '~/features/<name>'.
// - Route files in app/pages may also import a feature's *Page.vue component.
// - Inside a feature, use relative imports; reaching another feature uses '~/features/<name>'.
const FEATURE_ALIAS = String.raw`^(~|@|~~/app)/features/[^/]+/`

// Server aliases are a project convention; Nuxt also supports relative imports.
const SERVER_IMPORTS = [
  { regex: String.raw`^\.\./|^\./[^/]+/`, message: 'Use #server/ or #shared/ instead of relative server directory imports.' },
  { regex: String.raw`^(~~|@@)/(server|shared)(/|$)|^(~|@)/server(/|$)`, message: 'Use the Nuxt #server/ or #shared/ alias.' },
]
const FEATURE_INTERNAL = String.raw`^#server/features/[^/]+/(?!index(?:\.ts)?$).+`
const dynamicRestrictions = patterns => patterns.map(({ regex, message }) => ({
  selector: `ImportExpression[source.value=/${regex.replaceAll('/', '\\u002F')}/]`,
  message,
}))
const featureNames = readdirSync(new URL('./server/features/', import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name)
const otherFeatureInternals = name => ({
  regex: String.raw`^#server/features/(?!${name}(?:/|$))[^/]+/(?!index(?:\.ts)?$).+`,
  message: 'Reach another server feature only through #server/features/<name>.',
})

// The repository standard (docs/server/repositories.md, D194), checked where a rule can be.
const REPOSITORY_RULES = [
  { selector: 'TSAsExpression[typeAnnotation.typeName.name="Promise"]', message: 'Don\'t cast a query\'s result: let the return type check it (repositories.md → Reads).' },
  { selector: 'CallExpression[callee.object.name="db"][callee.property.name=/^(?:run|all|get|values)$/]', message: 'No raw statements in a repository: build it with the query builder (D53, repositories.md → Query API).' },
  { selector: 'TaggedTemplateExpression[tag.name="sql"] CallExpression[callee.property.name="getTime"]', message: 'Don\'t write a time as a number: compare the column with an operator (gt(column, now)) (repositories.md → Conditions).' },
]

// The layers inside a feature (docs/server/architecture.md → Inside a feature): dependencies point one
// way, procedure → service → repository → schema. Type-only imports are refused too.
const LAYERS = [
  {
    suffix: 'service',
    imports: [{
      regex: String.raw`^drizzle-orm(/|$)|\.schema(\.ts)?$|^#server/db/tables(\.ts)?$|^(hub:db|@nuxthub/db)([:/]|$)`,
      message: 'A service writes no SQL: put the query or statement in this feature\'s *.repository and call it (architecture.md → Inside a feature).',
    }],
  },
  {
    suffix: 'repository',
    imports: [
      {
        regex: String.raw`\.(service|procedures)(\.ts)?$`,
        message: 'A repository calls nothing above it: return rows or statements to the service that calls it (architecture.md → Inside a feature).',
      },
      {
        regex: String.raw`\.errors(\.ts)?$|^#server/utils/errors(\.ts)?$|^h3(/|$)`,
        message: 'A repository knows no business errors and no HTTP: return what it found and let the service throw (architecture.md → Inside a feature).',
      },
    ],
    syntax: REPOSITORY_RULES,
  },
  {
    suffix: 'procedures',
    imports: [{
      regex: String.raw`\.(repository|schema)(\.ts)?$|^drizzle-orm(/|$)|^#server/db/tables(\.ts)?$|^(hub:db|@nuxthub/db)([:/]|$)`,
      message: 'A procedure calls its service: move the query behind a function in this feature\'s *.service (architecture.md → Inside a feature).',
    }],
  },
]

// A cafe's pages (D141): `/`, `/admin…`, `/counter…`, `/orders…`, `/checkout` live under `/c/<slug>`.
// Links to them go through `useTenantPath()` (`tenantPath('/admin/products')`); a bare one would
// leave the cafe. API paths (`apiFetch('/admin/…')`) aren't links and aren't checked.
const CAFE_PAGE = String.raw`/^\/(?:admin|counter|orders|checkout)(?:[/?]|$)|^\/$/`
const CAFE_PAGE_START = String.raw`/^\/(?:admin|counter|orders|checkout)(?:[/?$]|$)/`
const CAFE_LINK_MESSAGE = 'A cafe\'s page lives under its address: use tenantPath(\'…\') from useTenantPath() (D141).'
const CAFE_LINK_RESTRICTIONS = [
  `CallExpression[callee.name="navigateTo"] > Literal[value=${CAFE_PAGE}]`,
  `CallExpression[callee.name="navigateTo"] > TemplateLiteral[quasis.0.value.raw=${CAFE_PAGE_START}]`,
  `CallExpression[callee.property.name=/^(?:push|replace)$/] > Literal[value=${CAFE_PAGE}]`,
  `CallExpression[callee.property.name=/^(?:push|replace)$/] > TemplateLiteral[quasis.0.value.raw=${CAFE_PAGE_START}]`,
  `Property[key.name=/^(?:to|path)$/] > Literal[value=${CAFE_PAGE}]`,
  `Property[key.name=/^(?:to|path)$/] > TemplateLiteral[quasis.0.value.raw=${CAFE_PAGE_START}]`,
].map(selector => ({ selector, message: CAFE_LINK_MESSAGE }))

// One date and time style (D195): timestamps go through app/utils/date-format.ts. Formatting one by
// hand brings a second style back ("Sept", 24-hour times, month first).
const DATE_FORMAT_MESSAGE = 'Format dates with formatDate, formatDateTime, formatTime, … from app/utils/date-format.ts (D195).'
const DATE_FORMAT_RESTRICTIONS = [
  'CallExpression[callee.property.name=/^toLocale(?:Date|Time)String$/]',
  // `toLocaleString` also formats numbers ("1,234"): only its date options are refused.
  'CallExpression[callee.property.name="toLocaleString"] > ObjectExpression > Property[key.name=/^(?:weekday|day|month|year|hour|minute|second|dateStyle|timeStyle)$/]',
  'NewExpression[callee.object.name="Intl"][callee.property.name="DateTimeFormat"]',
].map(selector => ({ selector, message: DATE_FORMAT_MESSAGE }))

// App reads go through useApiQuery, our API through apiClient (AGENTS.md, D291, data-fetching.md):
// a bare useFetch/useAsyncData/$fetch skips the shared request state, errors, freshness and session
// clearing. `ofetch` stays allowed for Better Auth and outside services. useApiQuery itself is exempt.
const FETCH_MESSAGE = 'Read with useApiQuery and call our API through apiClient (docs/reference/data-fetching.md).'
const FETCH_RESTRICTIONS = [
  'CallExpression[callee.name=/^use(?:Lazy)?(?:Fetch|AsyncData)$/]',
  'CallExpression[callee.name="$fetch"]',
  'CallExpression[callee.object.name="$fetch"]',
].map(selector => ({ selector, message: FETCH_MESSAGE }))

export default withNuxt(
  // No `v-html` (D244): Vue escapes text, `v-html` doesn't, and the CSP still allows inline scripts
  // (security.md → Request protection), so one `v-html` of a cafe's or customer's text is stored XSS.
  // The default only warns, which CI doesn't fail on.
  {
    files: ['**/*.vue'],
    rules: {
      'vue/no-v-html': 'error',
    },
  },
  {
    files: ['app/**/*.{ts,vue}'],
    ignores: ['app/pages/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          {
            regex: FEATURE_ALIAS,
            message: 'Import features through their public API: \'~/features/<name>\'.',
          },
          {
            regex: String.raw`^\.\./\.\./`,
            message: 'Don\'t reach into other features with relative paths; use \'~/features/<name>\'.',
          },
        ],
      }],
    },
  },
  {
    files: ['app/pages/**/*.vue'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: String.raw`${FEATURE_ALIAS}(?!components/\w+Page\.vue$)`,
          message: 'Pages may import a feature\'s public API or its *Page.vue component only.',
        }],
      }],
    },
  },
  // Drawers and bottom sheets don't drag (ui.md → Overlays): AppDrawer wraps UDrawer, nothing else uses it.
  // Back closes the overlay on top (D201): AppModal and AppSlideover wrap UModal and USlideover.
  // A time of day is a TimeInput: AM/PM changes with a tap, which a phone's keyboard can't type (D165).
  // A cafe's pages live under its address (D141): links go through `useTenantPath()`.
  {
    files: ['app/**/*.vue'],
    ignores: ['app/components/AppDrawer.vue', 'app/components/AppModal.vue', 'app/components/AppSlideover.vue', 'app/components/TimeInput.vue'],
    rules: {
      'vue/no-restricted-html-elements': ['error',
        { element: ['UDrawer'], message: 'Use <AppDrawer>: drawers don\'t drag (ui.md → Overlays).' },
        { element: ['UModal'], message: 'Use <AppModal>: Back closes it (D201).' },
        { element: ['USlideover'], message: 'Use <AppSlideover>: Back closes it (D201).' },
        { element: ['UInputTime'], message: 'Use <TimeInput>: AM/PM changes with a tap on phones (D165).' },
      ],
      'vue/no-restricted-static-attribute': ['error',
        { key: 'to', value: CAFE_PAGE, message: CAFE_LINK_MESSAGE },
        { key: 'type', value: 'datetime-local', message: 'Use <DateTimeInput>: the browser\'s picker can\'t be themed.' },
      ],
      'no-restricted-syntax': ['error',
        { selector: 'CallExpression[callee.name="resolveComponent"][arguments.0.value="UDrawer"]', message: 'Use AppDrawer: drawers don\'t drag (ui.md → Overlays).' },
        { selector: 'ImportSpecifier[imported.name="UDrawer"]', message: 'Use AppDrawer: drawers don\'t drag (ui.md → Overlays).' },
        { selector: 'CallExpression[callee.name="resolveComponent"][arguments.0.value=/^U(Modal|Slideover)$/]', message: 'Use AppModal / AppSlideover: Back closes them (D201).' },
        { selector: 'ImportSpecifier[imported.name=/^U(Modal|Slideover)$/]', message: 'Use AppModal / AppSlideover: Back closes them (D201).' },
        ...CAFE_LINK_RESTRICTIONS,
        ...DATE_FORMAT_RESTRICTIONS,
        ...FETCH_RESTRICTIONS,
      ],
      // The same in templates (`{{ new Date(at).toLocaleString(…) }}`), which the rule above doesn't read.
      'vue/no-restricted-syntax': ['error', ...DATE_FORMAT_RESTRICTIONS],
    },
  },
  {
    files: ['app/**/*.ts'],
    // Features name their sidebar entries inside the cafe; the layout gives them its address.
    ignores: ['app/features/*/navigation.ts', 'app/utils/navigation.ts', 'app/**/tests/**'],
    rules: {
      'no-restricted-syntax': ['error', ...CAFE_LINK_RESTRICTIONS, ...DATE_FORMAT_RESTRICTIONS, ...FETCH_RESTRICTIONS],
    },
  },
  // useApiQuery is the one place that wraps useAsyncData.
  {
    files: ['app/composables/useApiQuery.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...CAFE_LINK_RESTRICTIONS, ...DATE_FORMAT_RESTRICTIONS],
    },
  },
  // The date helpers themselves, and a zone's UTC offset ("GMT+07:00"), which isn't a date.
  {
    files: ['app/utils/date-format.ts', 'app/utils/timezones.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...CAFE_LINK_RESTRICTIONS, ...FETCH_RESTRICTIONS],
    },
  },
  // Server imports (docs/server/architecture.md → Imports and aliases).
  {
    files: ['server/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: SERVER_IMPORTS }],
      'no-restricted-syntax': ['error', ...dynamicRestrictions(SERVER_IMPORTS)],
    },
  },
  // Promises on the server are awaited or handed on (D292): a write that isn't awaited can be lost
  // when the Worker ends, and its error goes unseen. These rules need the type checker, so they read
  // Nuxt's generated server project; the app isn't checked (D292: its fire-and-forget calls, such as
  // `useMutation().execute()`, which never throws, are intended, and checking it took minutes).
  {
    files: ['server/**/*.ts', 'shared/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: ['./.nuxt/tsconfig.server.json'],
        tsconfigRootDir: fileURLToPath(new URL('.', import.meta.url)),
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    files: ['server/api/**/*.ts', 'server/routes/**/*.ts', 'server/tasks/**/*.ts', 'server/middleware/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [
        ...SERVER_IMPORTS,
        { regex: FEATURE_INTERNAL, message: 'Import a server feature through its index.ts: #server/features/<name>.' },
      ] }],
      'no-restricted-syntax': ['error', ...dynamicRestrictions([
        ...SERVER_IMPORTS,
        { regex: FEATURE_INTERNAL, message: 'Import a server feature through its index.ts: #server/features/<name>.' },
      ])],
    },
  },
  // Each feature may import its own internals; other features expose only index.ts.
  // Tests/evaluations intentionally inspect internals and fixtures.
  ...featureNames.flatMap(name => [
    {
      files: [`server/features/${name}/**/*.ts`],
      ignores: [`server/features/${name}/tests/**`, `server/features/${name}/eval/**`],
      rules: {
        'no-restricted-imports': ['error', { patterns: [...SERVER_IMPORTS, otherFeatureInternals(name)] }],
        'no-restricted-syntax': ['error', ...dynamicRestrictions([...SERVER_IMPORTS, otherFeatureInternals(name)])],
      },
    },
    // A later block replaces a rule as a whole, so each layer's block repeats the feature's patterns.
    ...LAYERS.map((layer) => {
      const patterns = [...SERVER_IMPORTS, otherFeatureInternals(name), ...layer.imports]
      return {
        files: [`server/features/${name}/*.${layer.suffix}.ts`],
        rules: {
          'no-restricted-imports': ['error', { patterns }],
          'no-restricted-syntax': ['error', ...dynamicRestrictions(patterns), ...(layer.syntax ?? [])],
        },
      }
    }),
  ]),
  // A schema may reference another feature's table for a foreign key (D134: `(tenant_id, branch_id)`
  // → branches), importing its *.schema.ts directly: a feature's index.ts reaches the database
  // through hub:db:schema, which is built from these files.
  {
    files: ['server/features/*/*.schema.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [
        ...SERVER_IMPORTS,
        {
          regex: String.raw`^#server/features/[^/]+/(?![^/]+\.schema(?:\.ts)?$).+`,
          message: 'A schema imports another feature only for its table: #server/features/<name>/<name>.schema.',
        },
      ] }],
    },
  },
  // The API is the contract (D291, docs/plans/api-contract.md): a new endpoint is a procedure, not a
  // file under server/api. These stay files, each for its reason in the plan's table. Last, so no
  // later block replaces it; a file it reports is refused whatever else applies.
  {
    files: ['server/api/**/*.ts'],
    ignores: [
      'server/api/[[]...].ts',
      'server/api/health.get.ts',
      'server/api/client-errors.post.ts',
      'server/api/openapi.json.get.ts',
      'server/api/docs.get.ts',
      'server/api/webhooks/**',
      'server/api/c/[[]slug]/admin/assistant/chat.post.ts',
      'server/api/c/[[]slug]/admin/media/index.post.ts',
      'server/api/c/[[]slug]/admin/media/photos/index.post.ts',
      'server/api/c/[[]slug]/admin/media/photos/[[]id]/source.get.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'Program',
        message: 'A new endpoint goes in the API contract (shared/contracts + <feature>.procedures.ts, D291), not in server/api. A route that cannot be a procedure joins the list in eslint.config.mjs and the plan with its reason.',
      }],
    },
  },
)
