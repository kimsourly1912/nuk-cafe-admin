// The app's requests as the browser makes them, for both servers `load.mjs` drives.
import { createHmac, randomUUID } from 'node:crypto'

/** Never a real address: `.example` can't exist. */
export const SITE = 'https://load.example'
export const SECRET = 'load-test-secret-at-least-32-characters-long'

/** The cookie Better Auth sets for a session the seed wrote. */
export function sessionCookie(token) {
  const signature = createHmac('sha256', SECRET).update(token).digest('base64')
  return `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`
}

/** An address of its own for visitor `n` (every address Cloudflare would report is one visitor or one Wi-Fi). */
export const addressOf = n => `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`

const request = (name, path, options = {}) => ({
  name,
  method: options.method ?? 'GET',
  path,
  body: options.body === undefined ? undefined : JSON.stringify(options.body),
  headers: {
    'origin': SITE,
    'cf-connecting-ip': options.from.address,
    ...(options.from.cookie && { cookie: options.from.cookie }),
    ...(options.body !== undefined && { 'content-type': 'application/json' }),
    ...(options.key && { 'idempotency-key': options.key }),
  },
})

/** `from` is `{ address, cookie }`; `cafe` a slug. */
export const requests = {
  menuPage: (from, cafe) => request('Menu page (HTML)', `/c/${cafe}`, { from }),
  session: from => request('Session check', '/api/auth/get-session', { from }),
  menu: (from, cafe, branch) => request('Menu', `/api/c/${cafe}/public/menu?branchId=${branch}`, { from }),
  branches: (from, cafe) => request('Branches', `/api/c/${cafe}/public/branches`, { from }),
  quote: (from, cafe, branchId, lines) => request('Quote', `/api/c/${cafe}/public/checkout/quote`, { from, method: 'POST', body: { branchId, lines } }),
  guest: from => request('Guest sign-in', '/api/auth/sign-in/anonymous', { from, method: 'POST', body: {} }),
  signIn: (from, email, password) => request('Email sign-in', '/api/auth/sign-in/email', { from, method: 'POST', body: { email, password } }),
  me: (from, cafe) => request('Customer profile', `/api/c/${cafe}/shop/me`, { from }),
  place: (from, cafe, order, key = randomUUID()) => request('Place order', `/api/c/${cafe}/shop/orders`, { from, method: 'POST', body: order, key }),
  order: (from, cafe, id) => request('Follow order', `/api/c/${cafe}/shop/orders/${id}`, { from }),
  orderTelegram: (from, cafe, id) => request('Order Telegram state', `/api/c/${cafe}/shop/orders/${id}/telegram`, { from }),
  myOrders: (from, cafe) => request('Your orders', `/api/c/${cafe}/shop/orders`, { from }),
  counterMe: (from, cafe) => request('Counter sign-in state', `/api/c/${cafe}/counter/me`, { from }),
  queue: (from, cafe, branch) => request('Counter queue', `/api/c/${cafe}/counter/${branch}/orders`, { from }),
  finished: (from, cafe, branch) => request('Counter finished', `/api/c/${cafe}/counter/${branch}/orders/finished`, { from }),
  soldOut: (from, cafe, branch) => request('Counter sold out', `/api/c/${cafe}/counter/${branch}/sold-out`, { from }),
  pay: (from, cafe, branch, id, version, key = randomUUID()) => request('Take payment', `/api/c/${cafe}/counter/${branch}/orders/${id}/pay`, { from, method: 'POST', body: { version, method: 'cash_usd' }, key }),
  ready: (from, cafe, branch, id, version, key = randomUUID()) => request('Mark ready', `/api/c/${cafe}/counter/${branch}/orders/${id}/ready`, { from, method: 'POST', body: { version }, key }),
  complete: (from, cafe, branch, id, version, key = randomUUID()) => request('Complete order', `/api/c/${cafe}/counter/${branch}/orders/${id}/complete`, { from, method: 'POST', body: { version }, key }),
  khqr: (from, cafe, branch, id) => request('Make KHQR', `/api/c/${cafe}/counter/${branch}/orders/${id}/khqr`, { from, method: 'POST', body: { currency: 'USD' } }),
  admin: (from, cafe, path, name) => request(name, `/api/c/${cafe}/admin/${path}`, { from }),
  health: from => request('Health', '/api/health', { from }),
}
