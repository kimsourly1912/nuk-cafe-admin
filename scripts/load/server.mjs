// The built Node server on a prepared database, for request times, errors and correctness.
// Its database is SQLite in the same process, so its speed says nothing about Cloudflare's.
import { spawn } from 'node:child_process'
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { copyBuild } from '../speed/serve.mjs'
import { SECRET, SITE } from './requests.mjs'

const support = file => new URL(`../../test/e2e/support/${file}`, import.meta.url).href

/** Telegram on this machine: answers every message at once. */
async function fakeTelegram() {
  let messages = 0
  const server = http.createServer((request, response) => {
    request.resume()
    messages++
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ ok: true, result: { message_id: messages, date: 1, chat: { id: 1, type: 'group' } } }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}`, count: () => messages, close: () => server.close() }
}

export async function startServer(options) {
  const { build, dir, dbFile, port } = options
  copyBuild(build, dir)
  // The database itself, not a copy: a year of history is several gigabytes.
  symlinkSync(dbFile, join(dir, 'sqlite.db'))
  const telegram = await fakeTelegram()
  const log = join(dir, 'server.log')
  writeFileSync(log, '')
  // Any other service is unreachable: the app has no Bakong, email or AI settings here.
  const app = spawn(process.execPath, ['--import', support('fake-password-ranges.mjs'), '--import', support('redirect-telegram.mjs'), join(dir, 'output/server/index.mjs')], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: dir, PORT: String(port), HOST: '127.0.0.1', NUXT_PUBLIC_SITE_URL: SITE, NUXT_BETTER_AUTH_SECRET: SECRET, NUXT_QR_SECRET: SECRET, NUXT_BAKONG_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), NUXT_TELEGRAM_BOT_TOKEN: '123:load-test-token', NUXT_TELEGRAM_BOT_USERNAME: 'LoadTestBot', NUXT_TELEGRAM_WEBHOOK_SECRET: SECRET, NUK_E2E_TELEGRAM_URL: telegram.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const lines = []
  for (const stream of [app.stdout, app.stderr]) stream.on('data', chunk => lines.push(String(chunk)))
  const agent = new http.Agent({ keepAlive: true, maxSockets: 2000 })
  const host = new URL(SITE).host

  function send(request) {
    return new Promise((resolve) => {
      const started = performance.now()
      const done = answer => resolve({ ...answer, ms: performance.now() - started })
      const call = http.request({ host: '127.0.0.1', port, agent, method: request.method, path: request.path, timeout: 30_000, headers: { ...request.headers, host, 'x-forwarded-proto': 'https', ...(request.body && { 'content-length': Buffer.byteLength(request.body) }) } }, (answer) => {
        const chunks = []
        answer.on('data', chunk => chunks.push(chunk))
        answer.on('end', () => done({ status: answer.statusCode, headers: answer.headers, text: Buffer.concat(chunks).toString() }))
        answer.on('error', error => done({ status: 0, headers: {}, text: error.message }))
      })
      call.on('timeout', () => call.destroy(new Error('No answer in 30 s')))
      call.on('error', error => done({ status: 0, headers: {}, text: error.message }))
      call.end(request.body)
    })
  }
  for (let tries = 0; ; tries++) {
    if ((await send({ method: 'GET', path: '/api/auth/get-session', headers: {} })).status === 200) break
    if (tries > 120 || app.exitCode !== null) throw new Error(`The built server did not start: ${lines.join('').slice(-2000)}`)
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  /** Busy share of one CPU core since the last call: Node runs the app on one. */
  let before = { ticks: 0, at: 0 }
  function cpu() {
    const fields = readFileSync(`/proc/${app.pid}/stat`, 'utf8').split(') ')[1].split(' ')
    const now = { ticks: Number(fields[11]) + Number(fields[12]), at: performance.now() }
    const share = (now.ticks - before.ticks) * 10 / (now.at - before.at)
    before = now
    return share
  }
  return {
    send,
    cpu,
    telegram,
    log: () => lines.join(''),
    async close() {
      agent.destroy()
      telegram.close()
      const ended = new Promise(resolve => app.once('exit', resolve))
      app.kill()
      await ended
    },
  }
}
