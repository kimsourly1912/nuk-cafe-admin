import { encode } from 'uqr'

/**
 * The drawings' sample QR codes: a copy of the app's `qrImage` (`app/utils/qr-code.ts`), so a change
 * there never touches these frozen docs (D320).
 */
export interface QrImage {
  /** Width and height in modules, quiet zone included. */
  size: number
  /** The dark modules, one square each. */
  path: string
}

export function qrImage(value: string): QrImage {
  const { data, size } = encode(value, { ecc: 'M', border: 4 })
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('')
  return { size, path }
}
