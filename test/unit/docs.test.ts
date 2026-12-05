import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import { CHECKED_FENCES, exampleFileName, extractDocsExamples } from '../../modules/docs-examples'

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
 * they may name files and endpoints that were removed since.
 */
const CURRENT_PAGES = FILES.filter((path) => {
  const name = relative(ROOT, path).replaceAll('\\', '/')
  return /^docs\/(reference|guides|server)\//.test(name) || ['AGENTS.md', 'docs/README.md', 'docs/feature-standard.md'].includes(name)
})

/**
 * Endpoints of features that aren't built, used on purpose in illustrative snippets. A file path
 * for one is exempt when its line says "illustrative": `// features/rewards/… (illustrative)`.
 */
const ILLUSTRATIVE_ENDPOINTS = new Set(['admin.rewards'])

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')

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
      .map(([heading, id, title]) => `| [${id}](decisions.md#${headingSlug(heading!.slice(4))}) | ${title} |`)
    // Each line above is the row to add (or correct) under "Entries by ID", in ID order.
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
        const fence = line.match(/^(\s*)```(.*\bcheck.*)$/)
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
})
