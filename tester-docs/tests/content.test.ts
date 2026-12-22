import { execFileSync } from 'node:child_process'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as v from 'valibot'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { flowArt } from '../app/flow-art'
import { docsFlowMapSchema, docsPageSchema } from '../schema'
import { staleSources, uncommittedFiles } from './stale-sources'

/**
 * The tester docs content (D295). Testers write bugs against a page's rule and case IDs and trust
 * its links, so they must hold: front matter as the collection's schema, sources that exist, links
 * to pages that exist, every ID defined once.
 */
const rootDir = fileURLToPath(new URL('../..', import.meta.url))
const contentDir = fileURLToPath(new URL('../content/', import.meta.url))
const REPOSITORY_BLOB = 'https://github.com/kimsourly1912/nuk-cafe-admin/blob/main/'

interface DocsFile { file: string, path: string, data: Record<string, unknown>, body: string }

/** Nuxt Content's address for a file: numbered prefixes (`1.start-here`) and `index` dropped. */
function pagePath(file: string) {
  const segments = file.replace(/\.md$/, '').split('/').map(segment => segment.replace(/^\d+\./, ''))
  if (segments.at(-1) === 'index') segments.pop()
  return ['/docs', ...segments].join('/')
}

function readDocs(): DocsFile[] {
  return globSync('**/*.md', { cwd: contentDir }).sort().map((file) => {
    const text = readFileSync(contentDir + file, 'utf8')
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)
    if (!match) throw new Error(`${file}: no front matter`)
    return { file, path: pagePath(file), data: parse(match[1]!) as Record<string, unknown>, body: match[2]! }
  })
}

/** Prose only: fenced code blocks show addresses and examples, not links or definitions. */
function prose(body: string) {
  return body.replace(/^```[\s\S]*?^```/gm, '')
}

const docs = readDocs()
const decisions = new Set(readFileSync(`${rootDir}docs/decision-index.md`, 'utf8').match(/\[D\d+\]/g)?.map(ref => ref.slice(1, -1)))
/** A rule (`ORDER-R3`) or test case (`ORDER-T12`) label. */
const ID = /\b[A-Z]{2,10}-[RT]\d+\b/g
/** A label is defined in the last cell of a table row, as code so it never wraps: ``| … | `ORDER-T12` |``. */
const DEFINITION = /^\|.*\|\s*`([A-Z]{2,10}-[RT]\d+)`\s*\|\s*$/gm

/** Sources that record status and plans, reworded often without changing a rule: not a reason to re-verify. */
const STATUS_PAGES = /^docs\/(?:plans\/|current-state\.md$|progress\.md$)/

/** The last commit that changed `path` (a file or folder), or undefined when none has. */
function lastCommit(path: string) {
  return execFileSync('git', ['log', '-1', '--format=%H', '--', path], { cwd: rootDir, encoding: 'utf8' }).trim() || undefined
}

/** Read once for every page: work an agent has not committed yet (D311). */
const uncommitted = uncommittedFiles(rootDir)

/** Whether `ancestor` is `commit` or comes before it. */
function isAncestor(ancestor: string, commit: string) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, commit], { cwd: rootDir, stdio: 'ignore' })
    return true
  }
  catch {
    return false
  }
}

describe('tester docs content', () => {
  it('has pages, and a start page at /docs', () => {
    expect(docs.map(doc => doc.path)).toContain('/docs')
  })

  it.each(docs.map(doc => [doc.file, doc] as const))('%s has the front matter the collection expects', (_, doc) => {
    expect(typeof doc.data.title === 'string' && doc.data.title.length > 0, 'title').toBe(true)
    expect(typeof doc.data.description === 'string' && doc.data.description.length > 0, 'description').toBe(true)
    const result = v.safeParse(docsPageSchema, doc.data)
    expect(result.issues?.map(issue => `${issue.path?.map(item => item.key).join('.')}: ${issue.message}`) ?? []).toEqual([])
  })

  it('has the git history the staleness check needs', () => {
    // A depth-1 checkout gives every file the same commit, so the check below would pass blindly.
    const commits = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }))
    expect(commits, 'Check out the full history (CI: fetch-depth: 0)').toBeGreaterThan(1)
  })

  it.each(docs.map(doc => [doc.file, doc] as const))('%s is edited again after a change to one of its sources', (_, doc) => {
    // A change to a source after the page's last edit may have changed what the page states. Commits
    // need the history: CI's unit job checks out every one. Uncommitted work counts too, so this
    // fails before the commit, not only on GitHub (D311).
    const page = `tester-docs/content/${doc.file}`
    const sources = (doc.data.sources as string[]).filter(source => !/^D\d+$/.test(source) && !STATUS_PAGES.test(source))
    const changed = staleSources({ page, sources, uncommitted, lastCommit, isAncestor })
    expect(changed, `${page}: ${changed.join(', ')} changed after this page's last edit. Read the page against the change, fix what moved, then update verifiedOn and verifiedCommit`).toEqual([])
  })

  it.each(docs.filter(doc => doc.file.startsWith('3.screens/')).map(doc => [doc.file, doc] as const))('%s names the screens it describes as sources', (_, doc) => {
    // Without a screen among its sources, a change to the labels and messages it quotes goes
    // unnoticed by the check above. A feature folder (`app/features/staff/`) or the screen files.
    expect((doc.data.sources as string[]).some(source => source.startsWith('app/'))).toBe(true)
  })

  it.each(docs.map(doc => [doc.file, doc] as const))('%s names sources that exist', (_, doc) => {
    const missing = (doc.data.sources as string[]).filter(source => /^D\d+$/.test(source) ? !decisions.has(source) : !existsSync(rootDir + source))
    expect(missing).toEqual([])
  })

  it.each(docs.map(doc => [doc.file, doc] as const))('%s links only to pages and files that exist', (_, doc) => {
    const paths = new Set(docs.map(page => page.path))
    const links = [...prose(doc.body).matchAll(/\]\(([^)\s]+)\)/g)].map(match => match[1]!)
    const broken = links.filter((link) => {
      const target = link.split('#')[0]!
      if (target.startsWith('/docs')) return !paths.has(target)
      if (target.startsWith(REPOSITORY_BLOB)) return !existsSync(rootDir + target.slice(REPOSITORY_BLOB.length))
      // Another page of ours by a relative path, or an address in the app: neither survives a move.
      return !/^https?:\/\//.test(target) && target !== ''
    })
    expect(broken).toEqual([])
  })

  // Markdown reads `<number>` as an HTML tag and drops it: "Order  is already refunded." (found by
  // the search, D295). Placeholders go in backticks, or an example value is written instead.
  it.each(docs.map(doc => [doc.file, doc] as const))('%s has no bare <placeholder> outside code', (_, doc) => {
    expect(prose(doc.body).replace(/`[^`\n]*`/g, '').match(/<[^>\n]+>/g) ?? []).toEqual([])
  })

  // Nuxt Content orders the tree by the file path as text, so `10.shop` sorts before `2.menu`.
  // Numbered names in one folder share a width (`01.` … `10.`); the number never reaches the address.
  it('numbers the files of each folder with prefixes of one width, so they sort as numbered', () => {
    const files = globSync('**/*', { cwd: contentDir }).filter(file => /^\d+\./.test(file.split('/').at(-1)!))
    const widths = new Map<string, Set<number>>()
    for (const file of files) {
      const parts = file.split('/')
      const folder = parts.slice(0, -1).join('/')
      widths.set(folder, (widths.get(folder) ?? new Set()).add(/^(\d+)\./.exec(parts.at(-1)!)![1]!.length))
    }
    expect([...widths].filter(([, set]) => set.size > 1).map(([folder]) => folder || '(root)')).toEqual([])
  })

  // The app bundles only the icons its source names (`icon.clientBundle.scan` in the root
  // nuxt.config.ts, `app/**`) and never fetches one, so an icon named only in Markdown shows as an
  // empty space. A card or callout uses an icon the app already names.
  it.each(docs.map(doc => [doc.file, doc] as const))('%s names only icons the app bundles', (_, doc) => {
    const bundled = new Set(globSync('app/**/*.{vue,ts}', { cwd: rootDir, exclude: ['app/generated/**'] })
      .flatMap(file => readFileSync(rootDir + file, 'utf8').match(/i-lucide-[a-z0-9-]+/g) ?? []))
    const icons = [...doc.body.matchAll(/icon="(i-lucide-[a-z0-9-]+)"/g)].map(match => match[1]!)
    expect(icons.filter(icon => !bundled.has(icon))).toEqual([])
  })

  // Every folder is a section (a header tab) or a group in one (Screens → Admin). Its
  // `.navigation.yml` names it and gives its icon (D301); without one the tab reads the folder name
  // ("How Its Built") and shows no icon. The collection loads these files (`content.config.ts`).
  it('names every folder in a .navigation.yml, with an icon the app bundles', () => {
    const bundled = new Set(globSync('app/**/*.{vue,ts}', { cwd: rootDir, exclude: ['app/generated/**'] })
      .flatMap(file => readFileSync(rootDir + file, 'utf8').match(/i-lucide-[a-z0-9-]+/g) ?? []))
    const folders = [...new Set(docs.map(doc => doc.file.split('/').slice(0, -1).join('/')).filter(Boolean))]
    const problems = folders.flatMap((folder) => {
      const file = `${folder}/.navigation.yml`
      if (!existsSync(contentDir + file)) return [`${file}: missing`]
      const data = parse(readFileSync(contentDir + file, 'utf8')) as { title?: unknown, icon?: unknown }
      if (typeof data?.title !== 'string' || !data.title) return [`${file}: no title`]
      if (typeof data.icon !== 'string' || !bundled.has(data.icon)) return [`${file}: icon ${String(data.icon)} is not bundled`]
      return []
    })
    expect(problems).toEqual([])
  })

  // A term a page names (`:docs-term{id="hmac"}`, `::docs-term-card{id="hmac"}`, D303) must have its
  // file in `content/terms/`, or the popover and the card show only the bare id.
  it('names only terms that have their file in content/terms/', () => {
    const terms = new Set(globSync('terms/*.yml', { cwd: contentDir }).map(file => file.slice('terms/'.length, -'.yml'.length)))
    const unknown = docs.flatMap(doc => [...doc.body.matchAll(/:docs-term(?:-card)?\{id="([^"]+)"\}/g)].map(match => match[1]!).filter(id => !terms.has(id)).map(id => `${id} (${doc.file})`))
    expect(unknown).toEqual([])
  })

  it('gives every term a title, what it is, why the app needs it and an example', () => {
    const problems = globSync('terms/*.yml', { cwd: contentDir }).flatMap((file) => {
      const data = parse(readFileSync(contentDir + file, 'utf8')) as Record<string, unknown>
      return ['title', 'what', 'why', 'example'].filter(key => typeof data?.[key] !== 'string' || !(data[key] as string).trim()).map(key => `${file}: no ${key}`)
    })
    expect(problems).toEqual([])
  })

  // A flow map (D304) is drawn from front matter beside the steps it opens: it must stay the same
  // steps, in the same order, failing exactly where a step has its "If it fails here".
  it('keeps every flow map the same as its page\'s steps', () => {
    const problems = docs.filter(doc => doc.data.flowMap).flatMap((doc) => {
      const map = v.parse(docsFlowMapSchema, doc.data.flowMap)
      const found: string[] = []
      const fail = (problem: string) => found.push(`${doc.file}: ${problem}`)
      if (!/^:docs-flow-map$/m.test(doc.body)) fail('has flowMap but no :docs-flow-map line')
      const block = /^::steps[^\n]*\n([\s\S]*?)^::$/m.exec(doc.body)
      const sections = block ? block[1]!.split(/^### /m).slice(1) : []
      const headings = sections.map(section => section.split('\n')[0]!.trim())
      const titles = map.steps.map(step => step.title)
      if (titles.join('\n') !== headings.join('\n')) fail(`map steps ${JSON.stringify(titles)} differ from the ::steps headings ${JSON.stringify(headings)}`)
      map.steps.forEach((step, index) => {
        const warns = /^:::warning/m.test(sections[index] ?? '')
        if (Boolean(step.fails) !== warns) fail(`step ${index + 1} ${step.fails ? 'fails on the map but has no :::warning' : 'has a :::warning but no fails on the map'}`)
      })
      const lanes = new Set(map.lanes.map(lane => lane.id))
      const phases = new Set(map.phases.map(part => part.id))
      const ids = map.steps.map(step => step.id)
      ids.filter((id, index) => ids.indexOf(id) !== index).forEach(id => fail(`step id ${id} twice`))
      for (const step of map.steps) {
        if (!lanes.has(step.lane)) fail(`step ${step.id}: no lane ${step.lane}`)
        if (!phases.has(step.phase)) fail(`step ${step.id}: no phase ${step.phase}`)
        for (const note of step.notes ?? []) if (!lanes.has(note.lane) || note.lane === step.lane) fail(`step ${step.id}: a note needs another lane than the step's (${note.lane})`)
      }
      if (map.art) {
        const art = flowArt[map.art]
        if (!art) fail(`no pictures named ${map.art} in app/flow-art/index.ts`)
        else {
          Object.keys(art.steps).filter(id => !ids.includes(id)).forEach(id => fail(`a drawing for step ${id}, which the map doesn't have`))
          art.scene((_x, _y, id) => {
            if (!ids.includes(id)) fail(`a pin in the scene for step ${id}, which the map doesn't have`)
            return ''
          })
        }
      }
      return found
    })
    expect(problems).toEqual([])
  })

  it('defines every rule and case ID once, and references only defined ones', () => {
    const definitions = docs.flatMap(doc => [...prose(doc.body).matchAll(DEFINITION)].map(match => `${match[1]} (${doc.file})`))
    const ids = definitions.map(definition => definition.split(' ')[0]!)
    expect(definitions.filter((_, index) => ids.indexOf(ids[index]!) !== index)).toEqual([])
    const defined = new Set(ids)
    const undefinedRefs = docs.flatMap(doc => [...prose(doc.body).matchAll(ID)].map(match => match[0]).filter(id => !defined.has(id)).map(id => `${id} (${doc.file})`))
    expect([...new Set(undefinedRefs)]).toEqual([])
  })
})
