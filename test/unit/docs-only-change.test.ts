import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * CI skips the browser tests when this script says a pull request is docs-only (D311), so a wrong
 * `true` would let an untested change merge. Runs the real script in a repository shaped like the
 * one GitHub checks out: HEAD is the merge of the branch into main.
 */
const SCRIPT = fileURLToPath(new URL('../../scripts/docs-only-change.mjs', import.meta.url))

let dir: string
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'ignore' })
const run = () => execFileSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

function write(name: string, text = `${name}\n`) {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
}

/** A branch with `change` committed, merged into a main that moved on meanwhile. */
function pullRequest(change: () => void) {
  git('switch', '-c', 'branch')
  change()
  git('add', '-A')
  git('commit', '--allow-empty', '-m', 'The change')
  git('switch', 'main')
  write('app/other.ts', 'moved on\n')
  git('commit', '-am', 'Main moves on')
  git('merge', '--no-ff', '-m', 'Merge', 'branch')
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'docs-only-'))
  git('init', '-b', 'main')
  for (const name of ['README.md', 'docs/guide.md', 'app/app.ts', 'app/other.ts', 'app/notes.txt', 'tester-docs/content/index.md', 'server/features/assistant/help/menu.md']) write(name)
  git('add', '.')
  git('commit', '-m', 'First')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('docs-only pull requests (D311)', () => {
  it.each<[string, string[], boolean]>([
    ['docs', ['docs/guide.md', 'docs/new/page.md'], true],
    ['docs and root Markdown', ['docs/guide.md', 'README.md'], true],
    ['docs and code', ['docs/guide.md', 'app/app.ts'], false],
    ['a tester page', ['tester-docs/content/index.md'], false],
    ['docs and a tester page', ['docs/guide.md', 'tester-docs/content/index.md'], false],
    ['the assistant\'s help', ['server/features/assistant/help/menu.md'], false],
    ['a workflow', ['.github/workflows/ci.yml'], false],
    ['a root file that isn\'t Markdown', ['package.json'], false],
    ['a folder whose name only starts with docs', ['docs-tools/run.md'], false],
  ])('%s', (_, files, docsOnly) => {
    pullRequest(() => files.forEach(file => write(file, 'changed\n')))
    expect(run()).toBe(`docs_only=${docsOnly}`)
  })

  it('runs everything when a file moves from the app into docs/', () => {
    pullRequest(() => git('mv', 'app/notes.txt', 'docs/notes.txt'))
    expect(run()).toBe('docs_only=false')
  })

  it('runs everything when nothing changed', () => {
    pullRequest(() => {})
    expect(run()).toBe('docs_only=false')
  })

  it('runs everything when HEAD isn\'t a merge, as in a run by hand', () => {
    write('docs/guide.md', 'changed\n')
    git('commit', '-am', 'Docs')
    expect(run()).toBe('docs_only=false')
  })

  it('runs everything when git can\'t read the changes', () => {
    rmSync(join(dir, '.git'), { recursive: true, force: true })
    expect(run()).toBe('docs_only=false')
  })
})
