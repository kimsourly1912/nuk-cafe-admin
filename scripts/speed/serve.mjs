// The site `speed.mjs` measures: a copy of a production build on its own sample cafe, behind an
// HTTP/2 front that compresses like Cloudflare. The built Node server alone speaks HTTP/1.1 and
// sends files uncompressed, which a slow network makes several times slower than the real site.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createSecureServer } from 'node:http2'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const QR_SECRET = 'speed-qr-secret-at-least-32-characters-long'
const BAKONG_KEY = Buffer.alloc(32, 7).toString('base64')

/** A build bakes in the path of its database and photos: the copy gets paths of its own, so the dev data is never touched. */
export function copyBuild(build, dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  cpSync(build, join(dir, 'output'), { recursive: true, verbatimSymlinks: true })
  const hub = join(dir, 'output/server/node_modules/@nuxthub')
  const patch = (file, pattern, value) => {
    const path = join(hub, file)
    const code = readFileSync(path, 'utf8')
    if (!pattern.test(code)) throw new Error(`${path} has no data path to replace: is ${build} a plain \`pnpm build\`?`)
    writeFileSync(path, code.replace(pattern, JSON.stringify(value)))
  }
  patch('db/db.mjs', /"file:[^"]*sqlite\.db"/, `file:${join(dir, 'sqlite.db')}`)
  patch('blob/blob.mjs', /"[^"]*\/blob"(?=\})/, join(dir, 'blob'))
}

/** Runs `run` with a TypeScript module of the repo, loaded with the server tests' aliases. */
export async function withModule(file, run) {
  const path = relative => join(ROOT, relative)
  const vite = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    resolve: { alias: { '#shared': path('shared'), '#server': path('server'), '~': path('app'), '#auth/schema': path('.nuxt/better-auth/schema.sqlite.ts'), 'hub:db:schema': path('.nuxt/hub/db/schema.mjs') } },
    plugins: [{ name: 'markdown-as-text', transform: (code, id) => (id.endsWith('.md') ? { code: `export default ${JSON.stringify(code)}`, map: null } : undefined) }],
  })
  try {
    return await run(await vite.ssrLoadModule(file))
  }
  finally {
    await vite.close()
  }
}

/** Fills the copy's database through the app's own services (`data.ts`). */
export function seedCafe(dir, photos) {
  return withModule('/scripts/speed/data.ts', ({ seedSpeedCafe }) => seedSpeedCafe({ dir, qrSecret: QR_SECRET, encryptionKey: BAKONG_KEY, photos }))
}

/** Starts the copied build and its front; `spki` lets Chrome trust this run's throwaway certificate. */
export async function serve(dir, port) {
  const origin = `https://localhost:${port}`
  const backend = port + 1
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
  const cert = readFileSync(join(dir, 'cert.pem'))
  const app = spawn(process.execPath, ['--import', new URL('../../test/e2e/support/fake-password-ranges.mjs', import.meta.url).href, join(dir, 'output/server/index.mjs')], {
    cwd: dir,
    env: { ...process.env, PORT: String(backend), HOST: '127.0.0.1', NUXT_PUBLIC_SITE_URL: origin, NUXT_BETTER_AUTH_SECRET: 'speed-better-auth-secret-at-least-32-characters', NUXT_QR_SECRET: QR_SECRET, NUXT_BAKONG_ENCRYPTION_KEY: BAKONG_KEY, NUXT_TELEGRAM_BOT_TOKEN: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const front = createSecureServer({ allowHTTP1: true, key: readFileSync(join(dir, 'key.pem')), cert }, forward(backend, `localhost:${port}`))
  await new Promise(resolve => front.listen(port, '127.0.0.1', resolve))
  for (let tries = 0; ; tries++) {
    if (await fetch(`http://127.0.0.1:${backend}/api/health`).then(() => true, () => false)) break
    if (tries > 120) throw new Error('The built server did not start.')
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64')
  return {
    origin,
    spki,
    close() {
      app.kill()
      front.close()
    },
  }
}

const COMPRESSIBLE = /^(?:text\/|application\/(?:json|javascript|manifest\+json)|image\/svg)/
function forward(port, host) {
  const zipped = new Map()
  return (request, response) => {
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !name.startsWith(':')))
    // Better Auth limits sign-ins per visitor address: each connection is a visitor.
    const visitor = `10.0.${request.socket.remotePort >> 8}.${request.socket.remotePort & 255}`
    const upstream = http.request({ host: '127.0.0.1', port, method: request.method, path: request.url, headers: { ...headers, host, 'x-forwarded-proto': 'https', 'cf-connecting-ip': visitor } }, (answer) => {
      const chunks = []
      answer.on('data', chunk => chunks.push(chunk))
      answer.on('end', () => {
        const rest = { ...answer.headers }
        // HTTP/2 has none of these.
        for (const name of ['connection', 'keep-alive', 'transfer-encoding']) delete rest[name]
        let body = Buffer.concat(chunks)
        if (body.length > 512 && COMPRESSIBLE.test(rest['content-type'] ?? '') && !rest['content-encoding']) {
          const file = request.url.startsWith('/_nuxt/') ? request.url : undefined
          body = zipped.get(file) ?? gzipSync(body, { level: 6 })
          if (file) zipped.set(file, body)
          rest['content-encoding'] = 'gzip'
          rest.vary = 'accept-encoding'
        }
        if (body.length) rest['content-length'] = String(body.length)
        response.writeHead(answer.statusCode, rest)
        response.end(body)
      })
    })
    upstream.on('error', () => {
      response.writeHead(502)
      response.end()
    })
    request.pipe(upstream)
  }
}

/** Which page, layout or component each browser file was built from, by file name. */
export function fileSources(dir) {
  const folder = join(dir, 'output/server/chunks')
  const sources = new Map()
  for (const file of readdirSync(folder, { recursive: true }).filter(name => name.endsWith('precomputed.mjs'))) {
    for (const [, source, built] of readFileSync(join(folder, file), 'utf8').matchAll(/"([^"]+)":\{(?:[^{}]*,)?file:["`]([^"`]+)["`]/g)) {
      if (!sources.has(built)) sources.set(built, source.replace(/^.*node_modules\//, ''))
    }
  }
  return sources
}
