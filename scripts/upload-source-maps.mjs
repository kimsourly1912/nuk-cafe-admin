// Sends the deployed build's source maps to Sentry (D330), so a stack trace shows our own source. The
// deploy job runs it after the deploy: node scripts/upload-source-maps.mjs
// Needs SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT; without all three it says so and does nothing.
// The built files are not changed: Sentry finds a map by the release (Nuxt's build ID, also in Workers
// Logs) and the `app:///…` address the reports use (`ownBrowserFile`, `ownServerFile`).
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Copies the scripts and their maps into one folder, laid out as the reports name them; returns the release. */
export function collectSourceMaps(output, folder) {
  const code = source => !/\.[^./\\]+$/.test(source) || /\.m?js(?:\.map)?$/.test(source)
  const collect = (from, to) => cpSync(join(output, from), join(folder, to), { recursive: true, filter: code })
  collect('public/_nuxt', '_nuxt')
  if (existsSync(join(output, 'source-maps/_nuxt'))) collect('source-maps/_nuxt', '_nuxt')
  collect('server', 'server')
  return JSON.parse(readFileSync(join(output, 'public/_nuxt/builds/latest.json'), 'utf8')).id
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env
  if (!SENTRY_AUTH_TOKEN || !SENTRY_ORG || !SENTRY_PROJECT) {
    console.log('Source maps not sent: SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT are not all set.')
    process.exit(0)
  }
  const root = fileURLToPath(new URL('..', import.meta.url))
  const folder = mkdtempSync(join(tmpdir(), 'source-maps-'))
  try {
    const release = collectSourceMaps(join(root, '.output'), folder)
    const command = ['exec', 'sentry', 'sourcemap', 'upload', `${SENTRY_ORG}/${SENTRY_PROJECT}`, folder, '--release', release, '--url-prefix', 'app:///', '--no-rewrite']
    // The tool reports its own use to Sentry unless told not to.
    const env = { ...process.env, SENTRY_CLI_NO_TELEMETRY: '1' }
    process.exitCode = spawnSync('pnpm', command, { cwd: root, stdio: 'inherit', env }).status ?? 1
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
