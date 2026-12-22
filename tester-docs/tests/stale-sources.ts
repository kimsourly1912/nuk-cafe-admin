import { execFileSync } from 'node:child_process'

/**
 * Whether a tester page was edited after its sources last changed (D311). Two signals:
 * - the last commits: what CI sees, where everything is committed;
 * - uncommitted work (staged, unstaged or untracked): what an agent sees, who runs the tests before
 *   committing. A changed source counts as changed, a changed page as edited again.
 */
export interface StaleSourcesOptions {
  /** The page's file, from the repository root. */
  page: string
  /** Files and folders, from the repository root; a folder may end in `/`. */
  sources: string[]
  /** `uncommittedFiles()`, read once for all pages. */
  uncommitted: string[]
  /** The last commit that changed a file or folder, or undefined when none has. */
  lastCommit: (path: string) => string | undefined
  /** Whether `ancestor` is `commit` or comes before it. */
  isAncestor: (ancestor: string, commit: string) => boolean
}

/** The sources that changed after the page, each with where: `app/app.vue (not committed)`. */
export function staleSources(options: StaleSourcesOptions): string[] {
  const { page, sources, uncommitted, lastCommit, isAncestor } = options
  if (hasChanges(page, uncommitted)) return [] // edited again, or a new page
  const pageCommit = lastCommit(page)
  if (!pageCommit) return []
  return sources.flatMap((source) => {
    if (hasChanges(source, uncommitted)) return [`${source} (not committed)`]
    const commit = lastCommit(source)
    return commit && !isAncestor(commit, pageCommit) ? [`${source} (${commit.slice(0, 8)})`] : []
  })
}

/** Whether `path` is one of the changed files, or a folder that holds one. */
function hasChanges(path: string, changed: string[]) {
  const name = path.replace(/\/$/, '')
  return changed.some(file => file === name || file.startsWith(`${name}/`))
}

/** Every file with staged, unstaged or untracked changes, from the repository root. */
export function uncommittedFiles(rootDir: string): string[] {
  // `-z`: names as they are, never quoted. `--no-renames`: a moved file is both its old and new name.
  // `--untracked-files=all`: each new file, not only its new folder, whatever the user's git config says.
  const output = execFileSync('git', ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], { cwd: rootDir, encoding: 'utf8' })
  // Each entry is two status letters, a space and the name.
  return output.split('\0').filter(Boolean).map(entry => entry.slice(3))
}
