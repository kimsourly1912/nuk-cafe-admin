import type { Page, Request } from 'playwright-core'

/**
 * An image the page uploaded: the multipart `part`'s type, bytes, size in pixels and first pixel
 * (`[red, green, blue, alpha]`; decoded in the page), or `null` when the request has no such part.
 */
export async function uploadedImage(page: Page, request: Request, part: string) {
  const body = new Uint8Array(request.postDataBuffer()!)
  const form = await new Response(body, { headers: { 'content-type': request.headers()['content-type']! } }).formData()
  const file = form.get(part) as File | null
  if (!file) return null
  const size = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return { width: bitmap.width, height: bitmap.height, corner: [...context.getImageData(0, 0, 1, 1).data] }
  }, [...new Uint8Array(await file.arrayBuffer())])
  return { type: file.type, byteSize: file.size, ...size }
}

/** What `photoWithHiddenData` hides in its file: a camera's text next to the picture. */
export const HIDDEN_PHOTO_DATA = 'GPS 11.5564N 104.9282E TestPhone 9'

/** A real JPEG with an Exif block, as a phone's camera writes one (place, device). */
export async function photoWithHiddenData(page: Page, width: number, height: number) {
  const jpeg = Buffer.from(await page.evaluate(async ([w, h]) => {
    const canvas = document.createElement('canvas')
    canvas.width = w!
    canvas.height = h!
    const context = canvas.getContext('2d')!
    context.fillStyle = '#7a4b2a'
    context.fillRect(0, 0, w!, h!)
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!), 'image/jpeg'))
    return [...new Uint8Array(await blob.arrayBuffer())]
  }, [width, height]))
  // An empty TIFF directory, then the text: valid Exif for a reader, and easy to find in the bytes.
  const exif = Buffer.concat([Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\0\0\0\0\0', 'latin1'), Buffer.from(HIDDEN_PHOTO_DATA)])
  const header = Buffer.from([0xFF, 0xE1, 0, 0])
  header.writeUInt16BE(exif.length + 2, 2)
  // Right after the start-of-image marker.
  return { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpeg.subarray(0, 2), header, exif, jpeg.subarray(2)]) }
}
