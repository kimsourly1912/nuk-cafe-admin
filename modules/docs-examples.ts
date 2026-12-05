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
 */
export interface DocsExample {
  /** `docs/reference/data-fetching.md:81`, the line of the opening fence. */
  source: string
  lang: 'ts' | 'vue'
  code: string
}

/** Info strings that mean "check me"; anything else with `check` in it is a typo the docs test reports. */
export const CHECKED_FENCES = { 'ts check': 'ts', 'vue check': 'vue' } as const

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
    let open: { lang: 'ts' | 'vue', start: number, body: string[] } | undefined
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
  return `${path!.replace(/\.md$/, '').replaceAll('/', '.')}.${line}.${example.lang}`
}

export default defineNuxtModule({
  meta: { name: 'docs-examples' },
  setup(_options, nuxt) {
    if (!nuxt.options._prepare) return
    for (const example of extractDocsExamples(nuxt.options.rootDir)) {
      addTemplate({
        filename: `docs-examples/${exampleFileName(example)}`,
        write: true,
        getContents: () => example.lang === 'ts'
          ? `// From ${example.source}: edit it there.\n${example.code}\n\nexport {}\n`
          : `<!-- From ${example.source}: edit it there. -->\n${example.code}\n`,
      })
    }
  },
})
