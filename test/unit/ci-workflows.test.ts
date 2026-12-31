import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/**
 * The deploy and backup jobs hold the Cloudflare token and the backup keys (D244). An action named
 * by a tag runs whatever its publisher later points that tag at, inside those jobs; a full commit
 * id can't move. The version stays readable in a comment after the id.
 */
const WORKFLOWS = new URL('../../.github/workflows/', import.meta.url)
const workflows = readdirSync(WORKFLOWS).filter(name => /\.ya?ml$/.test(name))
const read = (name: string) => readFileSync(new URL(name, WORKFLOWS), 'utf8').replaceAll('\r\n', '\n')

interface Step { name?: string, uses?: string, run?: string, env?: unknown, with?: unknown }
interface Job { if?: string, needs?: string | string[], environment?: unknown, concurrency?: { 'group': string, 'cancel-in-progress': boolean }, env?: unknown, steps?: Step[] }
interface Workflow { env?: unknown, jobs: Record<string, Job> }

const load = (name: string) => parse(read(name)) as Workflow
/** The secrets a part of a workflow asks for: `secrets.X`, or all of them at once. */
function secretsIn(part: unknown) {
  const expressions = JSON.stringify(part ?? null).match(/\$\{\{.*?\}\}/g) ?? []
  return expressions.flatMap(expression => [...expression.matchAll(/\bsecrets\b(?:\.(\w+))?/gi)].map(match => match[1] ?? '(all)'))
}
/** Steps that run code we didn't write: installing dependencies, and building with them. */
const runsDependencies = (step: Step) => /^pnpm\/|^actions\/setup-/.test(step.uses ?? '') || /\b(?:install|rebuild|nuxt|(?:pnpm|npm|yarn)\s+(?:run\s+)?build)\b/.test(step.run ?? '')
/** Steps that change Cloudflare: a deploy, or a database migration. */
const writes = (step: Step) => /wrangler deploy\b|db:migrate:/.test(step.run ?? '')
const GUARD = 'Refuse unless this run\'s commit is the newest on main'
const deployJobs = workflows.flatMap(name => Object.entries(load(name).jobs).filter(([, job]) => job.steps?.some(writes)).map(([id, job]) => [`${name} ${id}`, job] as const))

const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'))
afterAll(() => rmSync(bin, { recursive: true }))
/** Runs a step's script as GitHub does (`bash -e -o pipefail`), with `gh` answering `answer`; no answer: it fails. */
function runStep(step: Step, answer: string | null, env: Record<string, string>) {
  writeFileSync(join(bin, 'gh'), answer === null ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 })
  return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run!], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_STEP_SUMMARY: '/dev/null', ...env } })
}

const named = (job: Job, name: string) => job.steps!.findIndex(step => step.name === name)

/** Where a secret reaches further than the step that uses it (D327). */
function wideSecrets(workflow: Workflow) {
  const { jobs, ...top } = workflow
  return [
    ...secretsIn(top).map(secret => `workflow: ${secret}`),
    ...Object.entries(jobs).flatMap(([id, { steps = [], ...job }]) => [
      ...secretsIn(job).map(secret => `${id}: ${secret}`),
      ...steps.filter(runsDependencies).flatMap(step => secretsIn(step).map(secret => `${id} / ${step.name ?? step.uses}: ${secret}`)),
    ]),
  ]
}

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

  describe('secrets reach only the step that uses them (D327)', () => {
    it.each(workflows)('%s sets none for a workflow or a job, and gives none to an install or build step', (name) => {
      expect(wideSecrets(load(name))).toEqual([])
    })

    it.each<[string, Workflow, string[]]>([
      ['a workflow', { env: { A: '${{ secrets.KEY }}' }, jobs: {} }, ['workflow: KEY']],
      ['a job', { jobs: { one: { env: { A: '${{ secrets.KEY }}' } } } }, ['one: KEY']],
      ['every secret at once', { jobs: { one: { env: { A: '${{ toJSON(secrets) }}' } } } }, ['one: (all)']],
      ['an install step', { jobs: { one: { steps: [{ run: 'pnpm install --frozen-lockfile', env: { A: '${{ secrets.KEY }}' } }] } } }, ['one / undefined: KEY']],
      ['an install action', { jobs: { one: { steps: [{ uses: 'pnpm/setup@1', with: { token: '${{ secrets.KEY }}' } }] } } }, ['one / pnpm/setup@1: KEY']],
      ['a build step', { jobs: { one: { steps: [{ name: 'Build', run: 'pnpm build:staging', env: { A: '${{ secrets.KEY }}' } }] } } }, ['one / Build: KEY']],
      ['a deploy step', { jobs: { one: { steps: [{ run: 'pnpm exec wrangler deploy', env: { A: '${{ secrets.KEY }}' } }] } } }, []],
    ])('the rule sees %s', (_, workflow, found) => {
      expect(wideSecrets(workflow)).toEqual(found)
    })

    it.each(workflows)('%s installs without install scripts, and without the store cache, where a step has a secret', (name) => {
      for (const job of Object.values(load(name).jobs).filter(job => secretsIn(job.steps).length)) {
        const installs = job.steps!.filter(runsDependencies)
        expect(installs.map(step => step.run ?? step.with)).toEqual([
          { runtime: 'node@${{ steps.node.outputs.version }}', install: false },
          'pnpm install --frozen-lockfile --ignore-scripts',
        ])
      }
    })

    it('gives staging\'s Access token to the smoke check only', () => {
      const holders = Object.values(load('ci.yml').jobs).flatMap(job => job.steps ?? []).filter(step => secretsIn(step).some(secret => secret.startsWith('STAGING_ACCESS_')))
      expect(holders.map(step => step.name)).toEqual(['Smoke check'])
      expect(secretsIn(holders[0])).toEqual(['STAGING_ACCESS_CLIENT_ID', 'STAGING_ACCESS_CLIENT_SECRET'])
    })
  })

  describe.each(['staging', 'production'])('the %s deploy (D327)', (environment) => {
    const { jobs } = load('ci.yml')
    const build = jobs[`build-${environment}`]!
    const deploy = jobs[`deploy-${environment}`]!

    it('builds in a job with no secret and no environment, under the deploy\'s own condition', () => {
      expect(secretsIn(build)).toEqual([])
      expect(build.environment).toBeUndefined()
      expect(build.if).toBe(deploy.if)
      expect(deploy.needs).toContain(`build-${environment}`)
      expect(deploy.steps!.some(step => /\bbuild\b/.test(step.run ?? ''))).toBe(false)
    })

    it('hands over the build of this commit, hidden folder included', () => {
      const upload = build.steps!.find(step => step.uses?.startsWith('actions/upload-artifact@'))!.with
      const download = deploy.steps!.find(step => step.uses?.startsWith('actions/download-artifact@'))!.with
      const commit = environment === 'production' ? 'inputs.rollback || github.sha' : 'github.sha'
      const artifact = { name: `${environment}-build-\${{ ${commit} }}`, path: '.output' }
      expect(upload).toMatchObject({ ...artifact, 'include-hidden-files': true, 'if-no-files-found': 'error' })
      // No `run-id`: only an artifact of the same run.
      expect(download).toEqual(artifact)
    })

    it('checks the build, then migrates, then deploys, one deploy at a time', () => {
      const check = deploy.steps!.findIndex(step => step.run === `node scripts/check-release.mjs ${environment}`)
      expect(check).toBeGreaterThan(-1)
      expect(check).toBeLessThan(deploy.steps!.findIndex(step => secretsIn(step).length))
      expect(check).toBeLessThan(named(deploy, 'Apply database migrations'))
      expect(named(deploy, 'Apply database migrations')).toBeLessThan(named(deploy, 'Deploy the Worker'))
      expect(deploy.concurrency).toEqual({ 'group': `deploy-${environment}`, 'cancel-in-progress': false })
      // Before it is kept too, so a build that holds a secret is never uploaded.
      expect(build.steps!.findIndex(step => step.run === `node scripts/check-release.mjs ${environment}`)).toBeLessThan(build.steps!.findIndex(step => step.uses?.startsWith('actions/upload-artifact@')))
    })
  })

  describe('only the newest code of main is deployed (D333)', () => {
    it('covers every deploy', () => {
      expect(deployJobs.map(([name]) => name)).toEqual(['backup.yml deploy', 'ci.yml deploy-staging', 'ci.yml deploy-production', 'watchdog.yml deploy'])
    })

    it.each(deployJobs)('%s checks right before its first change', (_, job) => {
      expect(job.steps![job.steps!.findIndex(writes) - 1]!.name).toBe(GUARD)
    })

    it.each(deployJobs)('%s stops on an older commit, and when GitHub doesn\'t answer', (_, job) => {
      const guard = job.steps!.find(step => step.name === GUARD)!
      const status = (answer: string | null) => runStep(guard, answer, { GITHUB_SHA: 'a'.repeat(40) }).status
      expect(status('a'.repeat(40))).toBe(0)
      expect(status('b'.repeat(40))).not.toBe(0)
      expect(status(null)).not.toBe(0)
      expect(guard).not.toHaveProperty('if')
      expect(guard).not.toHaveProperty('continue-on-error')
    })

    it('older code is checked, built and deployed only by the rollback input, never on staging', () => {
      const { jobs } = load('ci.yml')
      const checkouts = Object.entries(jobs).flatMap(([id, job]) => job.steps!.filter(step => step.uses?.startsWith('actions/checkout@')).map(step => [id, (step.with as { ref?: string }).ref]))
      const ref = '${{ inputs.rollback }}'
      expect(Object.fromEntries(checkouts)).toEqual({ 'check': ref, 'e2e': ref, 'build-staging': undefined, 'deploy-staging': undefined, 'build-production': ref, 'deploy-production': ref })
    })

    it('a rollback names a full commit id, older on main, with production ticked', () => {
      const [check] = load('ci.yml').jobs['verified-release']!.steps!
      expect(check).toMatchObject({ if: 'inputs.rollback' })
      const status = (answer: string | null, env: Record<string, string> = {}) => runStep(check!, answer, { GITHUB_SHA: 'a'.repeat(40), ROLLBACK: 'b'.repeat(40), PRODUCTION: 'true', ...env }).status
      expect(status('ahead')).toBe(0)
      for (const other of ['identical', 'behind', 'diverged', null]) expect(status(other), String(other)).not.toBe(0)
      expect(status('ahead', { PRODUCTION: 'false' })).not.toBe(0)
      for (const id of ['main', 'b'.repeat(7), `${'b'.repeat(40)}x`]) expect(status('ahead', { ROLLBACK: id }), id).not.toBe(0)
    })
  })

  it.each(['staging', 'production'])('checks that %s is up right after the deploy; the source maps come last, and a failure there never fails it (D331)', (environment) => {
    const { steps } = load('ci.yml').jobs[`deploy-${environment}`]!
    const upload = steps!.filter(step => secretsIn(step).includes('SENTRY_AUTH_TOKEN'))
    expect(upload).toMatchObject([{ 'run': 'node scripts/upload-source-maps.mjs', 'continue-on-error': true }])
    const deployed = named({ steps }, 'Deploy the Worker')
    expect(named({ steps }, 'Smoke check')).toBe(deployed + 1)
    expect(steps!.indexOf(upload[0]!)).toBe(deployed + 2)
  })

  it('production waits for the checks and its approval (D211)', () => {
    const { jobs } = load('ci.yml')
    expect(jobs['verified-release']!.needs).toEqual(['check', 'e2e'])
    expect(jobs['build-production']!.needs).toEqual(['verified-release'])
    expect(jobs['deploy-production']!.needs).toEqual(['verified-release', 'build-production'])
    expect(jobs['deploy-production']!.environment).toMatchObject({ name: 'production' })
  })
})
