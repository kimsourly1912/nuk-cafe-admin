import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { addTemplate, defineNuxtModule } from 'nuxt/kit'

/**
 * Docs examples that compile (D296). A code block fenced as ```ts check or ```vue check in
 * docs/**.md is written to `.nuxt/docs-examples/` whenever Nuxt prepares types (`nuxt prepare`,
 * postinstall, `nuxt typecheck`), and test/tsconfig.json includes that folder, so `pnpm typecheck`
 * checks it with the app's own config and auto-imports. Not in dev or builds: nothing ships.
 *
 * A checked `ts` block is a whole module: declare what it uses (`declare const query: …`).
 * A checked `vue` block is a whole single-file component.
 *
 * A ```ts signature block sketches real declarations: each top-level `function`, `class`,
 * `interface`, `type` or `const` must be the same type as the real one in scope (an auto-import,
 * or an `import type` in the block). See `signatureModule`.
 */
export interface DocsExample {
  /** `docs/reference/data-fetching.md:81`, the line of the opening fence. */
  source: string
  lang: 'ts' | 'vue' | 'signature'
  code: string
}

/** Info strings that mean "check me"; anything else with `check` or `signature` in it is a typo the docs test reports. */
export const CHECKED_FENCES = { 'ts check': 'ts', 'vue check': 'vue', 'ts signature': 'signature' } as const

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return markdownFiles(path)
    return path.endsWith('.md') ? [path] : []
  })
}

/** Every checked example under `<rootDir>/docs`, in file and line order. */
export function extractDocsExamples(rootDir: string): DocsExample[] {
  const examples: DocsExample[] = []
  for (const file of markdownFiles(join(rootDir, 'docs')).sort()) {
    const lines = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').split('\n')
    let open: { lang: DocsExample['lang'], start: number, body: string[] } | undefined
    let inOtherFence = false
    lines.forEach((line, index) => {
      const fence = line.match(/^```(.*)$/)
      if (!fence) {
        open?.body.push(line)
        return
      }
      const info = fence[1]!.trim() as keyof typeof CHECKED_FENCES
      if (open) {
        examples.push({ source: `${relative(rootDir, file).replaceAll('\\', '/')}:${open.start}`, lang: open.lang, code: open.body.join('\n') })
        open = undefined
      }
      else if (inOtherFence) inOtherFence = false
      else if (info in CHECKED_FENCES) open = { lang: CHECKED_FENCES[info], start: index + 1, body: [] }
      else inOtherFence = true
    })
  }
  return examples
}

/** `docs/reference/data-fetching.md:81` → `reference.data-fetching.81.ts`. */
export function exampleFileName(example: DocsExample) {
  const [path, line] = example.source.replace(/^docs\//, '').split(':')
  return `${path!.replace(/\.md$/, '').replaceAll('/', '.')}.${line}.${example.lang === 'vue' ? 'vue' : 'ts'}`
}

const DECLARATION = /^(?:export\s+)?(?:declare\s+)?(?:async\s+)?(function|class|interface|type|const)\s+(\w+)/

/** How many type parameters follow `name` on its line: `<T, D = undefined>` → 2. */
function typeParameterCount(rest: string) {
  if (!rest.startsWith('<')) return 0
  let depth = 0
  let count = 1
  for (const char of rest) {
    if (char === '<' || char === '(' || char === '{' || char === '[') depth++
    else if (char === '>' || char === ')' || char === '}' || char === ']') {
      if (--depth === 0) return count
    }
    else if (char === ',' && depth === 1) count++
  }
  return count
}

/**
 * A ```ts signature block as a module that fails to compile when a sketch drifts from the code.
 * Each top-level declaration `X` is renamed `__doc_X` (values become `declare`),
 * and an assertion requires it to be the same type as the real `X`: a function by `typeof`, a
 * class by its instance and its static side, an `interface` or `type` by itself. Generic ones are
 * compared instantiated with placeholder arguments (`typeof f<A0>`): TypeScript doesn't find two
 * generic signatures identical even when every instance is. A `const` only needs the real value to fit the sketched type: its own
 * type is a literal nobody writes out. Names the block uses but doesn't declare are the real ones.
 */
export function signatureModule(code: string) {
  const assertions = new Map<string, string>()
  const body = code.split('\n').map((line) => {
    const match = line.match(DECLARATION)
    if (!match) return line
    const [declaration, kind, name] = match as unknown as [string, string, string]
    const doc = `__doc_${name}`
    const args = Array.from({ length: typeParameterCount(line.slice(declaration.length).trimStart()) }, (_, index) => `__DocArg<${index}>`)
    const list = args.length ? `<${args.join(', ')}>` : ''
    const same = kind === 'function'
      ? `__Same<typeof ${doc}${list}, typeof ${name}${list}>`
      : kind === 'const'
        ? `typeof ${name} extends typeof ${doc} ? true : false`
        : kind === 'class'
          ? `__Same<${doc}, ${name}> & __Same<Omit<typeof ${doc}, 'prototype'>, Omit<typeof ${name}, 'prototype'>>`
          : `__Same<${doc}${list}, ${name}${list}>`
    assertions.set(name, `export const __same_${name}: ${same} = true // the sketch of \`${name}\` differs from the real one`)
    const rename = kind === 'interface' || kind === 'type' ? `${kind} ${doc}` : `declare ${kind} ${doc}`
    return rename + line.slice(declaration.length)
  })
  return [
    ...body,
    '',
    '// Same type both ways, readonly and optional included.',
    'type __Same<A, B> = (<G>() => G extends A ? 1 : 2) extends (<G>() => G extends B ? 1 : 2) ? true : false',
    'type __DocArg<N extends number> = { readonly __docArg: N }',
    ...assertions.values(),
  ].join('\n')
}

function templateContents(example: DocsExample) {
  if (example.lang === 'vue') return `<!-- From ${example.source}: edit it there. -->\n${example.code}\n`
  const code = example.lang === 'signature' ? signatureModule(example.code) : example.code
  return `// From ${example.source}: edit it there.\n${code}\n\nexport {}\n`
}

export default defineNuxtModule({
  meta: { name: 'docs-examples' },
  setup(_options, nuxt) {
    if (!nuxt.options._prepare) return
    for (const example of extractDocsExamples(nuxt.options.rootDir)) {
      addTemplate({
        filename: `docs-examples/${exampleFileName(example)}`,
        write: true,
        getContents: () => templateContents(example),
      })
    }
  },
})
