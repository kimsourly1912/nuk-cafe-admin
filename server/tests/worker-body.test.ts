import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IMAGE_UPLOAD_MAX_BYTES, PHOTO_UPLOAD_MAX_BYTES } from '#shared/contracts/media'
import { DESIGN_MAX_BODY_BYTES } from '#shared/contracts/menu-designs'
import { LAYOUT_MAX_BODY_BYTES } from '#shared/contracts/shop-layout'
import { boundedWorkerRequest, workerBodyLimit } from '#server/utils/worker-body'

describe('Cloudflare entry body limits', () => {
  it('bounds all APIs, with only the two multipart upload exceptions', () => {
    expect(workerBodyLimit('/api/auth/sign-in/email')).toBe(64 * 1024)
    expect(workerBodyLimit('/api/c/cafe/admin/media/photos')).toBe(PHOTO_UPLOAD_MAX_BYTES)
    expect(workerBodyLimit('/api/c/cafe/admin/media')).toBe(IMAGE_UPLOAD_MAX_BYTES)
    expect(workerBodyLimit('/api/c/cafe/admin/media/photos/id/source')).toBe(64 * 1024)
    // A shop layout is saved whole (D273); its tables and other branch routes keep the default.
    expect(workerBodyLimit('/api/c/cafe/admin/branches/b1/layout')).toBe(LAYOUT_MAX_BODY_BYTES)
    expect(workerBodyLimit('/api/c/cafe/admin/branches/b1/tables')).toBe(64 * 1024)
    expect(workerBodyLimit('/api/c/cafe/admin/menu-designs')).toBe(DESIGN_MAX_BODY_BYTES)
    expect(workerBodyLimit('/api/c/cafe/admin/menu-designs/d1')).toBe(DESIGN_MAX_BODY_BYTES)
    expect(workerBodyLimit('/api/c/cafe/admin/menu-designs/d1/name')).toBe(64 * 1024)
    expect(workerBodyLimit('/c/cafe')).toBeUndefined()
  })

  it('rejects and cancels an oversized stream before Nitro can receive it', async () => {
    let reads = 0
    let canceled = false
    const body = new ReadableStream({
      pull(controller) {
        if (reads === 8) {
          controller.close()
          return
        }
        reads++
        controller.enqueue(new Uint8Array(64 * 1024))
      },
      cancel() { canceled = true },
    })
    const bounded = await boundedWorkerRequest(new Request('https://cafe.test/api/client-errors', { method: 'POST', body, duplex: 'half' } as RequestInit))
    expect(bounded).toBeInstanceOf(Response)
    const response = bounded as Response
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ data: { code: 'PAYLOAD_TOO_LARGE' } })
    expect(canceled).toBe(true)
    expect(reads).toBeLessThanOrEqual(3)
  })

  it('forwards valid bytes and authentication headers unchanged', async () => {
    const request = new Request('https://cafe.test/api/auth/sign-in/email', {
      method: 'POST', headers: { cookie: 'session=test', origin: 'https://cafe.test' }, body: '{"name":"ok"}',
    })
    const bounded = await boundedWorkerRequest(request) as Request
    expect(bounded.headers.get('cookie')).toBe('session=test')
    expect(bounded.headers.get('origin')).toBe('https://cafe.test')
    expect(await bounded.text()).toBe('{"name":"ok"}')
  })

  /** A body that says when it is read or canceled; `reads` stays 0 with no queue to fill ahead. */
  function watchedBody() {
    const seen = { reads: 0, canceled: false }
    const stream = new ReadableStream({
      pull(controller) {
        seen.reads++
        controller.enqueue(new Uint8Array(1024))
      },
      cancel() { seen.canceled = true },
    }, { highWaterMark: 0 })
    return { seen, stream }
  }

  it.each([
    ['/', undefined],
    ['/terms', '0'],
    ['/c/cafe', '1'],
    ['/c/cafe/admin/menu', '1024'],
    ['/media/x.webp', String(10 ** 9)],
    ['/api', undefined],
  ])('answers 405 to a body for a page or a file, unread (%s, content-length %s)', async (path, length) => {
    const { seen, stream } = watchedBody()
    const headers = length === undefined ? undefined : { 'content-length': length }
    const answer = await boundedWorkerRequest(new Request(`https://cafe.test${path}`, { method: 'POST', headers, body: stream, duplex: 'half' } as RequestInit))
    expect(answer).toBeInstanceOf(Response)
    const response = answer as Response
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(seen).toEqual({ reads: 0, canceled: true })
  })

  it('answers 413 to a body on a GET for a page, unread', async () => {
    const { seen, stream } = watchedBody()
    // The Fetch API can't build one; the Workers runtime can receive one.
    const request = { method: 'GET', url: 'https://cafe.test/c/cafe', headers: new Headers(), body: stream } as unknown as Request
    expect((await boundedWorkerRequest(request) as Response).status).toBe(413)
    expect(seen).toEqual({ reads: 0, canceled: true })
  })

  it('passes a page or file request without a body as it came', async () => {
    for (const method of ['GET', 'HEAD', 'POST']) {
      const request = new Request('https://cafe.test/c/cafe?item=1', { method })
      expect(await boundedWorkerRequest(request)).toBe(request)
    }
  })

  it('every route outside /api/ is only read (a GET): one that takes a body needs its own limit here', () => {
    const routes = readdirSync(join(import.meta.dirname, '../routes'), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(routes.length).toBeGreaterThan(0)
    expect(routes.filter(file => !file.endsWith('.get.ts'))).toEqual([])
  })
})
