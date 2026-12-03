import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'

// The pinned grammY Node transport uses node-fetch and node:https. Redirect only our synthetic bot
// to the loopback receiver, before Nitro loads grammY. Refuse any other Telegram request in e2e.
const originalRequest = https.request
const origin = new URL(process.env.NUK_E2E_TELEGRAM_URL)
const prefix = `/bot${process.env.NUXT_TELEGRAM_BOT_TOKEN}/`
https.request = (options, ...args) => {
  if ((options.hostname ?? options.host) !== 'api.telegram.org') return originalRequest(options, ...args)
  if (!options.path?.startsWith(prefix)) throw new Error('Unexpected Telegram fixture request')
  return http.request(new URL(options.path, origin), { headers: options.headers, method: options.method }, ...args)
}
syncBuiltinESMExports()
