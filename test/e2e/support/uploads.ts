import type { Page, Request } from 'playwright-core'

/**
 * An image the page uploaded: the multipart `part`'s type, bytes and size in pixels (decoded in the
 * page), or `null` when the request has no such part.
 */
export async function uploadedImage(page: Page, request: Request, part: string) {
  const body = new Uint8Array(request.postDataBuffer()!)
  const form = await new Response(body, { headers: { 'content-type': request.headers()['content-type']! } }).formData()
  const file = form.get(part) as File | null
  if (!file) return null
  const size = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    return { width: bitmap.width, height: bitmap.height }
  }, [...new Uint8Array(await file.arrayBuffer())])
  return { type: file.type, byteSize: file.size, ...size }
}
