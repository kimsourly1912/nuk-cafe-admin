// Prints `docs_only=true` when a pull request changes only documentation, else `docs_only=false`
// (D311). `.github/workflows/ci.yml` skips the browser tests on `true`, so every doubt is `false`.
//
// Documentation is a file under docs/ or a Markdown file in the repository root. tester-docs/ and
// server/**/*.md are not: they are built into the app.
//
// For a pull request, GitHub checks out the merge of the branch into main: its first parent is main,
// so the difference between the two is exactly what the pull request changes. Needs fetch-depth: 2.
import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

/** The changed files; `[]` when HEAD isn't a merge commit. */
function changedFiles() {
  const parents = git('rev-list', '--parents', '-1', 'HEAD').trim().split(' ').slice(1)
  if (parents.length !== 2) return []
  // `--no-renames`: a file moved into docs/ also counts where it was. `-z`: names are never quoted.
  return git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD').split('\0').filter(Boolean)
}

function isDocs(file) {
  return file.startsWith('docs/') || /^[^/]+\.md$/.test(file)
}

let files = []
try {
  files = changedFiles()
}
catch (error) {
  console.error(`Could not read the changed files, so everything runs: ${error.message}`)
}
console.log(`docs_only=${files.length > 0 && files.every(isDocs)}`)
