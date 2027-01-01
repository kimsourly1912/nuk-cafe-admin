/**
 * QR code downloads (D91, D339): a table's, or the cafe's menu. Where the names and the code go is
 * `qr-picture.ts`; the code itself is shared (`qrImage` in `app/utils/qr-code.ts`, D130).
 */
import { fileNamePart } from '#shared/utils/file-name'
import type { MeasureText, QrLabel } from './qr-picture'
import { qrPicture, qrPictureSvg } from './qr-picture'

/** A file name from the table's label: "Table 01" → `table-01-qr`, "តុ ១" → `តុ-១-qr`. */
export const qrFileName = (label: string) => `${fileNamePart(label, 'table')}-qr`

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

const fontOf = (fontSize: number) => `700 ${fontSize}px ${getComputedStyle(document.body).fontFamily}`

/** A canvas to measure and draw on, once the fonts these names need are there. */
async function readyCanvas(label: QrLabel) {
  // A font that can't be loaded leaves the browser's next one, which is there already.
  await document.fonts.load(fontOf(64), label.above + label.below).catch(() => {})
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')!
  const measure: MeasureText = (text, fontSize) => {
    context.font = fontOf(fontSize)
    return context.measureText(text).width
  }
  return { canvas, context, measure }
}

/** `fileName` without its ending. */
export async function downloadQrSvg(label: QrLabel, fileName: string) {
  const { measure } = await readyCanvas(label)
  download(new Blob([qrPictureSvg(qrPicture(label, measure))], { type: 'image/svg+xml' }), `${fileName}.svg`)
}

/** A PNG whose code is at least 1024 px wide. */
export async function downloadQrPng(label: QrLabel, fileName: string) {
  const { canvas, context, measure } = await readyCanvas(label)
  const { width, height, code, scale, codeTop, lines } = qrPicture(label, measure)
  canvas.width = width
  canvas.height = height
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#000'
  context.textAlign = 'center'
  for (const line of lines) {
    context.font = fontOf(line.fontSize)
    context.fillText(line.text, width / 2, line.y)
  }
  context.setTransform(scale, 0, 0, scale, 0, codeTop)
  context.fill(new Path2D(code.path))
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (png) download(png, `${fileName}.png`)
}
