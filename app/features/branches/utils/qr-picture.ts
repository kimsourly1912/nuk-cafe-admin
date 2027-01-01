import type { QrImage } from '~/utils/qr-code'
import { qrImage } from '~/utils/qr-code'

/**
 * A QR code with a name above it and a line below it, as one picture to download (D339). Printed
 * codes look alike, so a picture of the code alone gets mixed up. This file only works out where
 * everything goes (no canvas, no DOM); `qr.ts` draws the PNG and the SVG from it.
 */
export interface QrLabel {
  /** The address in the code. */
  value: string
  /** Above the code: the cafe's name. */
  above: string
  /** Below it: the table's name. */
  below: string
}

export type MeasureText = (text: string, fontSize: number) => number

export interface QrPicture {
  width: number
  height: number
  code: QrImage
  /** Pixels per module: a whole number, so the PNG's modules have sharp edges. */
  scale: number
  /** Where the code starts, its four-module quiet zone included. */
  codeTop: number
  /** Each line is centered on the picture; `y` is its baseline. */
  lines: { text: string, y: number, fontSize: number }[]
}

/** The code alone is at least this wide, as it was before names were added. */
const CODE_MIN_PX = 1024
/** Room for Khmer's vowels above the letters and its stacked letters below them. */
const LINE_HEIGHT = 1.5
const BASELINE = 1

/** One block of text: the biggest size in `sizes` whose whole words fit `maxLines`, else the smallest on more lines. */
const ABOVE = { sizes: [64, 56, 48, 40], maxLines: 2 }
const BELOW = { sizes: [104, 88, 72, 60], maxLines: 2 }

const segmenter = (granularity: 'word' | 'grapheme') => typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('km', { granularity }) : null
const words = segmenter('word')
const graphemes = segmenter('grapheme')

/**
 * A text's parts, never inside a Khmer character. An older browser ends a part at the sign that
 * stacks the next letter (U+17D2): joined here. Without segmentation at all the text stays whole.
 */
function partsOf(text: string, by: Intl.Segmenter | null): string[] {
  if (!by) return [text]
  const parts: string[] = []
  for (const { segment } of by.segment(text)) {
    if (parts.at(-1)?.endsWith('\u17D2')) parts[parts.length - 1] += segment
    else parts.push(segment)
  }
  return parts
}

/** Lines at most `maxWidth` wide: broken at spaces, else between words (Khmer writes none), else between characters. */
export function wrapText(text: string, maxWidth: number, width: (text: string) => number): string[] {
  const fits = (part: string) => width(part.trimEnd()) <= maxWidth
  const pieces = (text.match(/[^\s\u200B]+[\s\u200B]*/g) ?? []).flatMap(chunk =>
    fits(chunk) ? [chunk] : partsOf(chunk, words).flatMap(word => fits(word) ? [word] : partsOf(word, graphemes)))
  const lines: string[] = []
  for (const piece of pieces) {
    const line = lines.at(-1)
    if (line !== undefined && fits(line + piece)) lines[lines.length - 1] = line + piece
    else lines.push(piece)
  }
  return lines.map(line => line.trim()).filter(Boolean)
}

function fitText(text: string, maxWidth: number, block: typeof ABOVE, measure: MeasureText) {
  const at = (fontSize: number) => ({ fontSize, lines: wrapText(text, maxWidth, part => measure(part, fontSize)) })
  // Smaller before a word is broken.
  const wholeWords = (fontSize: number) => partsOf(text, words).every(word => measure(word, fontSize) <= maxWidth)
  const fitting = block.sizes.map(at).find(({ fontSize, lines }) => lines.length <= block.maxLines && wholeWords(fontSize))
  return fitting ?? at(block.sizes.at(-1)!)
}

export function qrPicture(label: QrLabel, measure: MeasureText): QrPicture {
  const code = qrImage(label.value)
  const scale = Math.ceil(CODE_MIN_PX / code.size)
  const width = code.size * scale
  const margin = 2 * scale
  // Narrower than the picture: the SVG is drawn with the reader's own font, which can be wider.
  const maxWidth = width * 0.84
  const lines: QrPicture['lines'] = []
  let y = margin
  const add = (text: string, block: typeof ABOVE) => {
    const fitted = fitText(text, maxWidth, block, measure)
    for (const line of fitted.lines) {
      lines.push({ text: line, fontSize: fitted.fontSize, y: Math.round(y + fitted.fontSize * BASELINE) })
      y += fitted.fontSize * LINE_HEIGHT
    }
    y = Math.ceil(y)
  }
  add(label.above, ABOVE)
  const codeTop = y
  y += width
  add(label.below, BELOW)
  return { width, height: y + margin, code, scale, codeTop, lines }
}

const XML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&apos;' }
/** Text for an XML file: escaped, and without the control characters XML refuses. */
const xmlText = (text: string) => text.replace(/\p{Cc}/gu, '').replace(/[&<>"']/g, sign => XML_ENTITIES[sign]!)

/** Fonts with Khmer letters on phones, Windows and Linux, then whatever the program has. */
const SVG_FONTS = '\'Noto Sans\', \'Noto Sans Khmer\', \'Khmer OS\', \'Leelawadee UI\', \'Khmer Sangam MN\', sans-serif'

/** The picture as a standalone SVG file, black on white. */
export function qrPictureSvg(picture: QrPicture): string {
  const { width, height, code, scale, codeTop, lines } = picture
  const texts = lines.map(({ text, y, fontSize }) => `<text x="${width / 2}" y="${y}" font-size="${fontSize}">${xmlText(text)}</text>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#fff"/>`
    + `<path transform="translate(0 ${codeTop}) scale(${scale})" d="${code.path}" fill="#000" shape-rendering="crispEdges"/>`
    + `<g font-family="${SVG_FONTS}" font-weight="700" text-anchor="middle" fill="#000">${texts}</g></svg>`
}
