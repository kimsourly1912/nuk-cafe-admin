import { IMAGE_UPLOAD_MAX_BYTES, PHOTO_UPLOAD_MAX_BYTES } from '#shared/contracts/media'
import { DESIGN_MAX_BODY_BYTES } from '#shared/contracts/menu-designs'
import { LAYOUT_MAX_BODY_BYTES } from '#shared/contracts/shop-layout'

/**
 * Nitro 2's Cloudflare adapter buffers bodies before route handlers. Enforce the cap first.
 * `undefined` outside `/api/`: nothing there takes a body.
 */
export function workerBodyLimit(path: string): number | undefined {
  if (!path.startsWith('/api/')) return undefined
  if (/^\/api\/c\/[^/]+\/admin\/media\/photos\/?$/.test(path)) return PHOTO_UPLOAD_MAX_BYTES
  if (/^\/api\/c\/[^/]+\/admin\/media\/?$/.test(path)) return IMAGE_UPLOAD_MAX_BYTES
  // A shop layout is saved whole (D273).
  if (/^\/api\/c\/[^/]+\/admin\/branches\/[^/]+\/layout\/?$/.test(path)) return LAYOUT_MAX_BODY_BYTES
  // So is a Menu Studio design (D345).
  if (/^\/api\/c\/[^/]+\/admin\/menu-designs(?:\/[^/]+)?\/?$/.test(path)) return DESIGN_MAX_BODY_BYTES
  return 64 * 1024
}

/** What a refused request is answered with. */
const REFUSED_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }

/**
 * The request Nitro may read, or the answer that refuses it. Pages and files (everything outside
 * `/api/`) are only read, with GET or HEAD, so a body there is refused without reading any of it.
 */
export async function boundedWorkerRequest(request: Request): Promise<Request | Response> {
  if (!request.body) return request
  const refuse = () => Response.json({ statusCode: 413, message: 'The request is too large.', data: { code: 'PAYLOAD_TOO_LARGE' } }, { status: 413, headers: REFUSED_HEADERS })
  const maxBytes = workerBodyLimit(new URL(request.url).pathname)
  if (maxBytes === undefined) {
    await request.body.cancel().catch(() => {})
    if (request.method === 'GET' || request.method === 'HEAD') return refuse()
    return new Response('Method not allowed', { status: 405, headers: { ...REFUSED_HEADERS, 'allow': 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' } })
  }
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) {
    await request.body.cancel().catch(() => {})
    return refuse()
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        return refuse()
      }
      chunks.push(value)
    }
  }
  finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new Request(request, { body: bytes })
}
