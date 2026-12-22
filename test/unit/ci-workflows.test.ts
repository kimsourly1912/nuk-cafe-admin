import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The deploy and backup jobs hold the Cloudflare token and the backup keys (D244). An action named
 * by a tag runs whatever its publisher later points that tag at, inside those jobs; a full commit
 * id can't move. The version stays readable in a comment after the id.
 */
const WORKFLOWS = new URL('../../.github/workflows/', import.meta.url)
const workflows = readdirSync(WORKFLOWS).filter(name => /\.ya?ml$/.test(name))
const read = (name: string) => readFileSync(new URL(name, WORKFLOWS), 'utf8').replaceAll('\r\n', '\n')

describe('GitHub Actions workflows (D244)', () => {
  it('finds the workflows', () => {
    expect(workflows).toContain('ci.yml')
  })

  it.each(workflows)('%s names every action by a full commit id', (name) => {
    const uses = [...read(name).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map(match => match[1]!)
    const unpinned = uses.filter(action => !action.startsWith('./') && !/@[0-9a-f]{40}$/.test(action))
    expect(unpinned).toEqual([])
  })

  it.each(workflows)('%s gives the workflow token no write access by default', (name) => {
    // A top-level block, so a new job can't inherit the repository's default token permissions.
    expect(read(name)).toMatch(/^permissions:\s*(?:\{\}|\n {2}contents: read\n(?! ))/m)
  })

  it.each(workflows)('%s keeps the checkout token out of .git/config (D292)', (name) => {
    // `actions/checkout` saves the token in .git/config unless told not to; no step uses git after
    // it. A step runs from its `uses:` line to the next line that starts a step.
    const lines = read(name).split('\n')
    const checkouts = lines.flatMap((line, i) => /^\s*(?:-\s+)?uses:\s*actions\/checkout@/.test(line) ? [i] : [])
    const persisting = checkouts.filter((start) => {
      const end = lines.findIndex((line, i) => i > start && /^\s*-\s/.test(line))
      const step = lines.slice(start, end === -1 ? undefined : end).join('\n')
      return !/^\s+persist-credentials:\s*false\s*$/m.test(step)
    }).map(start => `line ${start + 1}`)
    expect(persisting).toEqual([])
  })

  it('skips the e2e steps, never the e2e jobs, and only for a pull request (D311)', () => {
    // The ruleset waits for `e2e (1/6)` to `e2e (6/6)`: a job skipped by its own `if` never reports
    // those names. A run by hand has no scope step, so a production release tests everything.
    const [, afterE2e = ''] = read('ci.yml').split(/^ {2}e2e:\n/m)
    const [job = ''] = afterE2e.split(/^ {2}[\w-]+:\n/m)
    expect(job.match(/^ {4}if:.*$/m)?.[0]).toBe(`    if: github.event_name != 'push'`)
    const steps = job.split(/^ {6}- /m).slice(1)
    const scope = steps.find(step => step.includes('id: scope'))
    expect(scope).toContain(`if: github.event_name == 'pull_request'`)
    expect(scope).toContain('continue-on-error: true')
    const tests = steps.find(step => step.includes('pnpm test:e2e'))
    expect(tests).toContain(`if: steps.scope.outputs.docs_only != 'true'`)
  })
})
