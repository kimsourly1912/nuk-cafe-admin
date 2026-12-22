import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { staleSources, uncommittedFiles } from './stale-sources'

const PAGE = 'tester-docs/content/lists.md'

/** Commits are numbers in order here: 'c1' comes before 'c2'. */
function check(options: { commits: Record<string, string>, uncommitted?: string[], sources: string[] }) {
  const { commits, uncommitted = [], sources } = options
  return staleSources({
    page: PAGE,
    sources,
    uncommitted,
    lastCommit: path => commits[path],
    isAncestor: (ancestor, commit) => ancestor <= commit,
  })
}

describe('staleSources (D311)', () => {
  const committed = { [PAGE]: 'c2', 'app/lists.ts': 'c1', 'app/features/staff/': 'c1' }

  it('passes when the page was committed with or after its sources', () => {
    expect(check({ commits: committed, sources: ['app/lists.ts'] })).toEqual([])
    expect(check({ commits: { ...committed, 'app/lists.ts': 'c2' }, sources: ['app/lists.ts'] })).toEqual([])
  })

  it('names a source committed after the page', () => {
    expect(check({ commits: { ...committed, 'app/lists.ts': 'c3' }, sources: ['app/lists.ts'] })).toEqual(['app/lists.ts (c3)'])
  })

  it('names a source with uncommitted changes', () => {
    expect(check({ commits: committed, uncommitted: ['app/lists.ts'], sources: ['app/lists.ts'] })).toEqual(['app/lists.ts (not committed)'])
  })

  it('names a folder source with an uncommitted file in it, not one whose name only starts the same', () => {
    const sources = ['app/features/staff/']
    expect(check({ commits: committed, uncommitted: ['app/features/staff/new/List.vue'], sources })).toEqual(['app/features/staff/ (not committed)'])
    expect(check({ commits: committed, uncommitted: ['app/features/staff-rota/List.vue'], sources })).toEqual([])
  })

  it('counts a page with uncommitted changes as edited again', () => {
    const uncommitted = ['app/lists.ts', PAGE]
    expect(check({ commits: { ...committed, 'app/features/staff/': 'c3' }, uncommitted, sources: ['app/lists.ts', 'app/features/staff/'] })).toEqual([])
  })

  it('passes a new page, committed nowhere yet', () => {
    expect(check({ commits: { 'app/lists.ts': 'c1' }, uncommitted: [PAGE], sources: ['app/lists.ts'] })).toEqual([])
  })
})

describe('uncommittedFiles (D311)', () => {
  let dir: string
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'ignore' })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uncommitted-'))
    git('init')
    for (const name of ['same.ts', 'edited.ts', 'staged.ts', 'moved.ts', 'deleted.ts']) writeFileSync(join(dir, name), `${name}\n`)
    git('add', '.')
    git('commit', '-m', 'First')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('lists staged, unstaged, untracked, moved and deleted files', () => {
    expect(uncommittedFiles(dir)).toEqual([])
    writeFileSync(join(dir, 'edited.ts'), 'edited\n')
    writeFileSync(join(dir, 'staged.ts'), 'staged\n')
    git('add', 'staged.ts')
    git('mv', 'moved.ts', 'to.ts')
    rmSync(join(dir, 'deleted.ts'))
    mkdirSync(join(dir, 'new folder'))
    writeFileSync(join(dir, 'new folder', 'ថ្មី.ts'), 'new\n')
    expect(uncommittedFiles(dir).sort()).toEqual(['deleted.ts', 'edited.ts', 'moved.ts', 'new folder/ថ្មី.ts', 'staged.ts', 'to.ts'])
  })
})
