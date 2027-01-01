import type { Locator, Page } from 'playwright-core'
import { encode } from 'uqr'

/**
 * Whether a picture holds the QR code of `value`, compared module by module with the code alone.
 * Not a scan: Chromium on Linux has no BarcodeDetector and no QR reader is installed. It proves that
 * the code is whole, unscaled by a fraction and has its blank border, not that a phone reads it.
 *
 * The code fills the picture's width (a download: looked for at every height), or is the largest
 * centered square (`centered`: a screenshot of the code's own element).
 */
export async function holdsQrCode(page: Page, picture: Uint8Array, value: string, options: { centered?: boolean } = {}) {
  const { data } = encode(value, { ecc: 'M', border: 4 })
  return page.evaluate(async ({ bytes, modules, centered }) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const { width, height } = bitmap
    const context = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const pixels = context.getImageData(0, 0, width, height).data
    const side = Math.min(width, height)
    const left = (width - side) / 2
    const scale = side / modules.length
    const isDark = (x: number, y: number) => pixels[(Math.floor(y) * width + Math.floor(x)) * 4]! < 128
    const matchesAt = (top: number) => modules.every((row, y) => row.every((dark, x) => isDark(left + (x + 0.5) * scale, top + (y + 0.5) * scale) === dark))
    if (centered) return matchesAt((height - side) / 2)
    for (let top = 0; top <= height - side; top++) {
      if (matchesAt(top)) return true
    }
    return false
  }, { bytes: [...picture], modules: data, centered: options.centered ?? false })
}

/** The code as it looks on the page now (on paper, after `emulateMedia({ media: 'print' })`). */
export async function showsQrCode(page: Page, code: Locator, value: string) {
  return holdsQrCode(page, await code.screenshot(), value, { centered: true })
}
