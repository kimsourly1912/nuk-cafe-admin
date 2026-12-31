import { describe, expect, inject, it } from 'vitest'

// Real production-mode HTTP responses, no API mocks or browser executable required.
const host = inject('e2eHost')
const directives = (policy: string) => Object.fromEntries(policy.split(';').map((part) => {
  const [name, ...sources] = part.trim().split(/\s+/)
  return [name, sources]
}))

describe('analytics and sensitive-page headers', () => {
  it('allows only the automatic beacon script on a public menu, preserving same-origin connections', async () => {
    const response = await fetch(`${host}/c/nuk`)
    expect(response.status).toBe(200)
    const csp = directives(response.headers.get('content-security-policy')!)
    expect(csp['script-src']).toContain('https://static.cloudflareinsights.com/beacon.min.js')
    expect(csp['script-src']).toContain('https://static.cloudflareinsights.com/beacon.min.js/')
    expect(csp['connect-src']).toEqual(['\'self\'', 'blob:'])
    expect(csp['frame-ancestors']).toEqual(['\'none\''])
    expect(response.headers.get('referrer-policy')).toBe('strict-origin')
    expect(response.headers.get('strict-transport-security')).toContain('max-age=31536000')
  })

  it.each([
    '/table/not-a-real-token',
    '/reset-password?token=not-a-secret',
    '/c/nuk/orders/not-a-real-order',
    '/c/nuk/checkout',
    '/c/nuk/admin/login',
    '/c/nuk/counter/login',
    '/platform/sign-in',
  ])('keeps the third-party beacon blocked on a direct visit to %s', async (path) => {
    const response = await fetch(`${host}${path}`, { redirect: 'manual' })
    const csp = directives(response.headers.get('content-security-policy')!)
    expect(csp['script-src']).toEqual(['\'self\'', '\'unsafe-inline\'', 'https://challenges.cloudflare.com'])
    expect(csp['frame-src']).toEqual(['https://challenges.cloudflare.com'])
    expect(csp['connect-src']).toEqual(['\'self\'', 'blob:'])
    expect(response.headers.get('referrer-policy')).toBe('strict-origin')
  })

  it.each(['/table/not-a-real-token', '/reset-password?token=not-a-secret', '/verify-email', '/email-verified?token=not-a-secret'])('prevents edge HTML transformation and caching on %s', async (path) => {
    const response = await fetch(`${host}${path}`, { redirect: 'manual' })
    const cache = response.headers.get('cache-control')!
    expect(cache).toContain('no-transform')
    expect(cache).toContain('no-store')
  })
})

describe('addresses that lead nowhere', () => {
  const visit = (path: string) => fetch(`${host}${path}`, { headers: { accept: 'text/html' } })

  it('answers another software\'s address with a short plain 404', async () => {
    const response = await visit('/index.php')
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('text/plain')
    expect(await response.text()).toBe('Not found')
  })

  it('keeps the app\'s own page for an ordinary wrong address', async () => {
    const response = await visit('/no-such-page')
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('text/html')
  })
})
