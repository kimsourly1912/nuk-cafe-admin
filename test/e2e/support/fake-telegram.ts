import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export const FAKE_TELEGRAM_TOKEN = '123:e2e-telegram-token'

/** The local HTTP receiver for the e2e server's Telegram client. Record methods without content. */
export async function startFakeTelegram(): Promise<{ url: string, close: () => void }> {
  const calls: string[] = []
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/__test/calls') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify(calls))
      return
    }
    const prefix = `/bot${FAKE_TELEGRAM_TOKEN}/`
    const method = request.url?.startsWith(prefix) ? request.url.slice(prefix.length) : undefined
    if (request.method !== 'POST' || (method !== 'sendMessage' && method !== 'sendDocument')) {
      response.writeHead(404).end()
      return
    }
    request.resume()
    request.on('end', () => {
      calls.push(method)
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ ok: true, result: { message_id: calls.length } }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }
}
