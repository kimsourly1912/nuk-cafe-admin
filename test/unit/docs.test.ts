import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import { CHECKED_FENCES, exampleFileName, extractDocsExamples, signatureModule } from '../../modules/docs-examples'

/**
 * The agent documentation stays navigable (D296): every relative link and heading anchor resolves,
 * the decision index lists every decision, and the feature reference names every feature with a
 * public API, and examples marked ```ts check / ```vue check are picked up for type checking. Agents follow these links instead of reading whole files, so a dead one sends them
 * to the wrong place or to a full-file read.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SKIP_DIRS = new Set(['node_modules', '.git', '.output', '.nuxt', '.data'])

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : markdownFiles(path)
    return path.endsWith('.md') ? [path] : []
  })
}

const FILES = [
  ...markdownFiles(join(ROOT, 'docs')),
  ...markdownFiles(join(ROOT, '.claude')),
  ...['AGENTS.md', 'CLAUDE.md'].map(name => join(ROOT, name)),
]
/**
 * The pages agents copy code from. Decisions, progress, history, reviews and plans are records:
 * they may name files and endpoints that were removed since. So may the standard for the frozen
 * tester docs (D320).
 */
const CURRENT_PAGES = FILES.filter((path) => {
  const name = relative(ROOT, path).replaceAll('\\', '/')
  if (name === 'docs/guides/flow-docs.md') return false
  return /^docs\/(reference|guides|server)\//.test(name) || ['AGENTS.md', 'docs/README.md', 'docs/feature-standard.md'].includes(name)
})

/**
 * Endpoints of features that aren't built, used on purpose in illustrative snippets. A file path
 * for one is exempt when its line says "illustrative": `// features/rewards/… (illustrative)`.
 */
const ILLUSTRATIVE_ENDPOINTS = new Set(['admin.rewards'])

/** Codes the pages name that come from outside our code, with where they come from. */
const EXTERNAL_CODES = new Map([
  ['NODE_VERSION', 'a Cloudflare Workers Builds variable'],
  ['PNPM_VERSION', 'a Cloudflare Workers Builds variable'],
  ['E_SENDER_DOMAIN_NOT_AVAILABLE', 'a Cloudflare Email Service error'],
  ['SQLITE_TOOBIG', 'a SQLite error'],
  ['TOTP_ALREADY_ENABLED', 'a Better Auth error'],
  ['DECRYPT_OK', 'printed by the restore drill\'s own command'],
  ['UPPER_SNAKE', 'the naming style itself'],
])

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')

/** Our code, workflows and config: where a name the docs quote must still exist. */
const SOURCE_DIRS = ['app', 'server', 'shared', 'modules', 'test', 'ops', 'scripts', '.github', 'tester-docs']
const SOURCE_FILE = /\.(?:ts|mts|vue|mjs|js|json|jsonc|ya?ml|toml|sh)$/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : sourceFiles(path)
    return SOURCE_FILE.test(name) ? [path] : []
  })
}

let sourceText: string | undefined
function allSource() {
  sourceText ??= [
    ...SOURCE_DIRS.flatMap(dir => sourceFiles(join(ROOT, dir))),
    ...readdirSync(ROOT).filter(name => SOURCE_FILE.test(name) && statSync(join(ROOT, name)).isFile()).map(name => join(ROOT, name)),
  ].map(read).join('\n')
  return sourceText
}

/** A file's text plus the app and shared modules it imports, where its documented members may live. */
function withImports(path: string) {
  const text = read(path)
  const imported = [...text.matchAll(/from '((?:~\/|#shared\/|\.)[^']+)'/g)].flatMap(([, spec]) => {
    const base = spec!.startsWith('~/')
      ? join(ROOT, 'app', spec!.slice(2))
      : spec!.startsWith('#shared/') ? join(ROOT, 'shared', spec!.slice(8)) : resolve(dirname(path), spec!)
    const file = [base, `${base}.ts`, join(base, 'index.ts')].find(candidate => existsSync(candidate) && statSync(candidate).isFile())
    return file ? [read(file)] : []
  })
  return [text, ...imported].join('\n')
}

/** Where each composable (`useX`) and component (`<X>`) the reference documents is defined. */
let definitions: { composables: Map<string, string>, components: Map<string, string> } | undefined
function definitionsOf() {
  if (definitions) return definitions
  const composables = new Map<string, string>()
  for (const path of [...sourceFiles(join(ROOT, 'app')), ...sourceFiles(join(ROOT, 'shared'))]) {
    if (!path.endsWith('.ts') || /[/\\]tests[/\\]|\.test\.ts$/.test(path)) continue
    for (const match of read(path).matchAll(/export (?:async )?function (use[A-Z]\w*)\b|export const (use[A-Z]\w*)\s*=/g))
      composables.set((match[1] ?? match[2])!, path)
  }
  const byName = new Map<string, string[]>()
  for (const path of sourceFiles(join(ROOT, 'app')).filter(path => path.endsWith('.vue'))) {
    const name = basename(path, '.vue')
    byName.set(name, [...byName.get(name) ?? [], path])
  }
  // A name two files share (a feature's own `ListPage`) is ambiguous: not checked.
  const components = new Map([...byName].filter(([, paths]) => paths.length === 1).map(([name, paths]) => [name, paths[0]!]))
  definitions = { composables, components }
  return definitions
}

/** Lines outside fenced code blocks, with their 1-based line numbers. */
function proseLines(text: string) {
  let inFence = false
  return text.split('\n').flatMap((line, index) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return []
    }
    return inFence ? [] : [{ line, number: index + 1 }]
  })
}

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens. */
function headingSlug(heading: string) {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

const anchorCache = new Map<string, Set<string>>()
function anchorsOf(path: string) {
  const cached = anchorCache.get(path)
  if (cached) return cached
  const anchors = new Set<string>()
  const seen = new Map<string, number>()
  for (const { line } of proseLines(read(path))) {
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/)
    if (heading) {
      const slug = headingSlug(heading[1]!)
      const count = seen.get(slug)
      anchors.add(count === undefined ? slug : `${slug}-${count + 1}`)
      seen.set(slug, (count ?? -1) + 1)
    }
    for (const match of line.matchAll(/<a (?:name|id)="([^"]+)"/g)) anchors.add(match[1]!)
  }
  anchorCache.set(path, anchors)
  return anchors
}

describe('agent documentation (D296)', () => {
  it('finds the documentation', () => {
    expect(FILES.length).toBeGreaterThan(50)
  })

  it('keeps AGENTS.md under 8 KiB, since every session loads it', () => {
    // Move detail to the page that owns it (docs/README.md → Maintenance) instead of raising this.
    expect(statSync(join(ROOT, 'AGENTS.md')).size).toBeLessThan(8192)
  })

  it('has no broken relative links or anchors', () => {
    const broken: string[] = []
    for (const file of FILES) {
      for (const { line, number } of proseLines(read(file))) {
        for (const match of line.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
          const url = match[1]!
          if (/^[a-z]+:/i.test(url)) continue
          const [path, hash] = url.split('#')
          const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file
          const where = `${relative(ROOT, file)}:${number} → ${url}`
          if (!existsSync(target)) broken.push(`${where} (no such file)`)
          else if (hash && target.endsWith('.md') && !anchorsOf(target).has(decodeURIComponent(hash).toLowerCase()))
            broken.push(`${where} (no such heading)`)
        }
      }
    }
    expect(broken).toEqual([])
  })

  it('lists every decision in the decision index', () => {
    const decisions = proseLines(read(join(ROOT, 'docs/decisions.md')))
      .map(({ line }) => line.match(/^### (D\d+):\s*(.*)$/))
      .filter(match => match !== null)
    const index = read(join(ROOT, 'docs/decision-index.md'))
    const missing = decisions
      .filter(([heading, id]) => !index.includes(`| [${id}](decisions.md#${headingSlug(heading!.slice(4))}) |`))
      .map(([heading, id, title]) => `| [${id}](decisions.md#${headingSlug(heading!.slice(4))}) | ${title} | |`)
    // Each line above is the row to add (or correct) under "Entries by ID", in ID order; the last
    // cell is "Replaced by", filled when a later decision replaces or amends this one.
    expect(missing).toEqual([])
  })

  it('names every feature with a public API in the feature reference', () => {
    const reference = read(join(ROOT, 'docs/reference/features.md'))
    const features = readdirSync(join(ROOT, 'app/features'))
      .filter(name => existsSync(join(ROOT, 'app/features', name, 'index.ts')))
    expect(features.filter(name => !reference.includes(`| \`${name}\` |`))).toEqual([])
  })

  it('marks checked examples only with a fence the type check picks up', () => {
    // An indented or misspelled marker (```typescript check, ```ts checked) would silently skip the check.
    const wrong: string[] = []
    for (const file of markdownFiles(join(ROOT, 'docs'))) {
      read(file).split('\n').forEach((line, index) => {
        const fence = line.match(/^(\s*)```(.*\b(?:check|signature).*)$/)
        if (fence && (fence[1] || !(fence[2]!.trim() in CHECKED_FENCES)))
          wrong.push(`${relative(ROOT, file)}:${index + 1} → ${line.trim()}`)
      })
    }
    expect(wrong).toEqual([])
  })

  it('writes every checked example to its own file', () => {
    const examples = extractDocsExamples(ROOT)
    expect(examples.length).toBeGreaterThanOrEqual(4)
    expect(examples.filter(example => !example.code.trim()).map(example => example.source)).toEqual([])
    const names = examples.map(exampleFileName)
    expect(new Set(names).size).toBe(names.length)
  })

  it('compares every signature block with something real', () => {
    // A ```ts signature block whose declarations aren't at the start of a line (indented, or
    // `export default`) would compile without comparing anything.
    const empty = extractDocsExamples(ROOT)
      .filter(example => example.lang === 'signature' && !signatureModule(example.code).includes('__same_'))
      .map(example => example.source)
    expect(empty).toEqual([])
  })

  it('names only files that exist in the pages agents copy from', () => {
    // `app/…`, `server/…` and friends from the repository root; `features/…` and the other app
    // folders as the app reference writes them. Placeholders (`<feature>`, `*`, `…`) are skipped.
    const missing: string[] = []
    for (const file of CURRENT_PAGES) {
      read(file).split('\n').forEach((line, index) => {
        if (/illustrative/i.test(line)) return
        const names = [
          ...[...line.matchAll(/`([^`\s]+)`/g)].map(match => match[1]!),
          ...[...line.matchAll(/^\s*(?:\/\/|<!--)\s*(\S+\.(?:ts|vue))\b/g)].map(match => match[1]!),
        ]
        for (const name of names) {
          const path = name.replace(/[:#].*$/, '').replace(/[/.,]+$/, '')
          const root = /^(?:app|server|shared|test|modules|ops|scripts|tester-docs|docs)\//.test(path)
          const app = /^(?:features|composables|components|utils|pages|layouts)\//.test(path)
          if ((!root && !app) || /[<*{[…]|\.\.\./.test(path)) continue
          if (!existsSync(join(ROOT, app ? `app/${path}` : path)))
            missing.push(`${relative(ROOT, file)}:${index + 1} → ${path}`)
        }
      })
    }
    expect(missing).toEqual([])
  })

  it('calls only endpoints the API contract has', () => {
    const missing: string[] = []
    for (const file of CURRENT_PAGES) {
      read(file).split('\n').forEach((line, index) => {
        for (const match of line.matchAll(/\bapiClient((?:\.[a-z]\w*)+)/gi)) {
          const segments = match[1]!.slice(1).split('.')
          if (ILLUSTRATIVE_ENDPOINTS.has(segments.slice(0, 2).join('.'))) continue
          let node: unknown = apiContract
          for (const segment of segments) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined
          if (node === undefined) missing.push(`${relative(ROOT, file)}:${index + 1} → apiClient${match[1]}`)
        }
      })
    }
    expect(missing).toEqual([])
  })

  it('names only codes that exist in our code, workflows or config', () => {
    // `UPPER_SNAKE` in backticks: error codes, constants, environment and workflow variables.
    // `NUXT_*` variables are derived from the runtime config's keys, so they are not spelled in code.
    const source = allSource()
    const missing: string[] = []
    for (const file of CURRENT_PAGES) {
      read(file).split('\n').forEach((line, index) => {
        if (/illustrative/i.test(line)) return
        for (const [, code] of line.matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g)) {
          if (code!.startsWith('NUXT_') || EXTERNAL_CODES.has(code!)) continue
          if (!new RegExp(`\\b${code}\\b`).test(source)) missing.push(`${relative(ROOT, file)}:${index + 1} → ${code}`)
        }
      })
    }
    expect(missing).toEqual([])
  })

  it('documents only members a composable or component has', () => {
    // A table row starting with a name (`execute(input)`, `count: number`, `@toggle-all`) under a
    // heading that names one composable (`useMutation`) or component (`<BulkActionsBar>`), at any
    // depth below it, must name something in that file or the app and shared modules it imports.
    const { composables, components } = definitionsOf()
    const missing: string[] = []
    let rows = 0
    for (const file of CURRENT_PAGES) {
      let sections: { depth: number, path?: string, name?: string }[] = []
      for (const { line, number } of proseLines(read(file))) {
        const heading = line.match(/^(#{1,6})\s+(.*)$/)
        if (heading) {
          const depth = heading[1]!.length
          const named = [
            ...[...heading[2]!.matchAll(/`(use[A-Z]\w*)/g)].map(([, name]) => [name!, composables.get(name!)] as const),
            ...[...heading[2]!.matchAll(/`<([A-Z]\w*)>`/g)].map(([, name]) => [name!, components.get(name!)] as const),
          ].filter(([, path]) => path)
          sections = [...sections.filter(section => section.depth < depth), named.length === 1 ? { depth, name: named[0]![0], path: named[0]![1] } : { depth }]
          continue
        }
        const owner = sections.findLast(section => section.path)
        const row = line.match(/^\| `[@#]?([a-zA-Z_$][\w$-]*)/)
        if (!owner || !row) continue
        rows++
        const name = row[1]!
        const camel = name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
        const text = withImports(owner.path!)
        if (![name, camel].some(candidate => new RegExp(`(?<![\\w$])${candidate.replace('$', '\\$')}(?![\\w$])`).test(text)))
          missing.push(`${relative(ROOT, file)}:${number} → ${owner.name}: ${name}`)
      }
    }
    expect(rows).toBeGreaterThan(100)
    expect(missing).toEqual([])
  })
})
