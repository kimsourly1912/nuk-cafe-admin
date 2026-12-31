const ascii = (text: string) => [...text].map(c => c.charCodeAt(0))
const be32 = (n: number) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255]

/** The start of a PNG that says it is `width` × `height`: enough for every check of ours, which never decodes. */
export const pngBytes = (width = 10, height = 10): Uint8Array<ArrayBuffer> =>
  new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, ...ascii('IHDR'), ...be32(width), ...be32(height), 8, 6, 0, 0, 0])

/** A JPEG up to its first frame header. */
export const jpegBytes = (width = 10, height = 10): Uint8Array<ArrayBuffer> =>
  new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xC0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0])

/** An extended WebP (VP8X), whose header holds sizes up to 24 bits. */
export const webpBytes = (width = 10, height = 10): Uint8Array<ArrayBuffer> => {
  const le24 = (n: number) => [n & 255, n >>> 8 & 255, n >>> 16 & 255]
  return new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)])
}
