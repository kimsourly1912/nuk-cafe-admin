import { describe, expect, it, vi } from 'vitest'
import { serverAnswers } from '~/utils/server-answers'

// Before the app loads a page again by itself (D338): only our own server's answer counts.
describe('whether the server answers', () => {
  const answering = (body: string, status = 200) => serverAnswers(async () => new Response(body, { status }))

  it('yes for the health check, also while it says the service is late', async () => {
    expect(await answering('{"status":"ok"}')).toBe(true)
    expect(await answering('{"status":"unavailable"}', 503)).toBe(true)
  })

  it('no for a failed request, a Wi-Fi sign-in page, or another server\'s error', async () => {
    expect(await serverAnswers(async () => {
      throw new TypeError('Failed to fetch')
    })).toBe(false)
    expect(await answering('<html>Sign in to this Wi-Fi</html>')).toBe(false)
    expect(await answering('null')).toBe(false)
    expect(await answering('{"error":"bad gateway"}', 502)).toBe(false)
  })

  it('asks past the browser\'s cache, and not for ever', async () => {
    const ask = vi.fn<typeof fetch>(async () => new Response('{"status":"ok"}'))
    await serverAnswers(ask)
    expect(ask).toHaveBeenCalledWith('/api/health', { cache: 'no-store', signal: expect.any(AbortSignal) })
  })
})
