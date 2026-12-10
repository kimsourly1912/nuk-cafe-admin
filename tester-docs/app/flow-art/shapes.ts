import type { QrImage } from '../../../app/utils/qr-code'

/**
 * Drawing pieces for flow pages' pictures (D304): a phone, a QR, a server, a database, arrows and
 * text, as SVG strings. Colours are the page's own tokens, so every drawing follows light and dark.
 * Only our own drawings use these: the strings never contain text a visitor typed.
 */

const tint = (token: string) => `color-mix(in oklab, var(${token}) 14%, var(--ui-bg))`

/** The colours a drawing may use. */
export const C = {
  ink: 'var(--ui-text-highlighted)',
  ink2: 'var(--ui-text-muted)',
  bg: 'var(--ui-bg)',
  soft: 'var(--ui-bg-elevated)',
  muted: 'var(--ui-bg-accented)',
  line: 'var(--ui-border)',
  blue: 'var(--ui-info)',
  blueBg: tint('--ui-info'),
  amber: 'var(--ui-warning)',
  amberBg: tint('--ui-warning'),
  red: 'var(--ui-error)',
  redBg: tint('--ui-error'),
  green: 'var(--ui-success)',
  wood: 'color-mix(in oklab, var(--ui-warning) 55%, black)',
} as const

/** Text placed in a drawing: escaped, since step titles come from the page's front matter. */
export function escapeXml(text: string) {
  return text.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)
}

interface TextOptions {
  size?: number
  weight?: number
  fill?: string
  mono?: boolean
  anchor?: 'start' | 'middle' | 'end'
}

export function text(x: number, y: number, value: string, options: TextOptions = {}) {
  const { size = 13, weight = 600, fill = C.ink, mono = false, anchor = 'start' } = options
  const family = mono ? 'var(--font-mono, ui-monospace, monospace)' : 'inherit'
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" style="font-family:${family};font-size:${size}px;font-weight:${mono ? 500 : weight};fill:${fill}">${escapeXml(value)}</text>`
}

export function box(x: number, y: number, width: number, height: number, fill: string = C.bg, stroke: string = C.line) {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`
}

/**
 * A straight arrow with its head drawn as a path, not an SVG marker: markers are looked up by id
 * across the whole page, and the page can show several drawings at once.
 */
export function arrow(x1: number, y1: number, x2: number, y2: number, color: string = C.ink2, dashed = false) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const head = (turn: number) => `${x2 - 9 * Math.cos(angle + turn)} ${y2 - 9 * Math.sin(angle + turn)}`
  return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${color}" stroke-width="2" fill="none"${dashed ? ' stroke-dasharray="6 5"' : ''}/><path d="M${head(0.45)}L${x2} ${y2}L${head(-0.45)}z" fill="${color}"/>`
}

/** A printed QR stays black on white in both themes. A cross marks a retired code. */
export function qr(x: number, y: number, size: number, image: QrImage, crossed = false) {
  const cross = crossed ? `<path d="M${x - 4} ${y - 4}L${x + size + 4} ${y + size + 4}M${x + size + 4} ${y - 4}L${x - 4} ${y + size + 4}" stroke="${C.red}" stroke-width="4" stroke-linecap="round"/>` : ''
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 ${image.size} ${image.size}" shape-rendering="crispEdges" aria-hidden="true"><rect width="${image.size}" height="${image.size}" fill="#fff"/><path d="${image.path}" fill="#000"/></svg>${cross}`
}

/** A phone with an empty screen, then `screen` drawn on top of it. */
export function phone(x: number, y: number, width: number, height: number, screen = '') {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="12" fill="${C.ink}"/><rect x="${x + 5}" y="${y + 12}" width="${width - 10}" height="${height - 24}" rx="4" fill="${C.bg}"/>${screen}`
}

/** A server: three stacked units. */
export function server(x: number, y: number, width: number, height: number) {
  const unit = (height - 24) / 3
  const units = [0, 1, 2].map((k) => {
    const top = y + 14 + k * unit
    return `<rect x="${x + 12}" y="${top}" width="${width - 24}" height="${unit - 8}" rx="4" fill="${C.bg}" stroke="${C.blue}" stroke-width="1.2"/><circle cx="${x + 24}" cy="${top + (unit - 8) / 2}" r="3" fill="${C.blue}"/>`
  }).join('')
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="10" fill="${C.blueBg}" stroke="${C.blue}" stroke-width="2"/>${units}`
}

/** A database: a cylinder. */
export function database(x: number, y: number, width: number, height: number) {
  const half = width / 2
  return `<path d="M${x} ${y + 12}v${height - 24}c0 7 0 12 ${half} 12s${half} -5 ${half} -12v-${height - 24}" fill="${C.amberBg}" stroke="${C.amber}" stroke-width="2"/><ellipse cx="${x + half}" cy="${y + 12}" rx="${half}" ry="12" fill="${C.amberBg}" stroke="${C.amber}" stroke-width="2"/>`
}

/** One drawing of a flow: the scene above its map, with numbered pins, and one small drawing per step. */
export interface FlowArt {
  /** The scene's viewBox width and height. */
  size: [number, number]
  /** What the scene shows, for screen readers. */
  label: string
  /** The scene; `pin(x, y, stepId)` places a step's number, which opens the step. */
  scene: (pin: (x: number, y: number, stepId: string) => string) => string
  /** Small drawings (viewBox 360 × 150) by step id. A step may have none. */
  steps: Record<string, () => string>
  /**
   * Larger drawings placed in the page's text with `:docs-flow-figure{art name}`, for an idea a step
   * explains in several parts (how a code is made). Each opens large in the zoom modal.
   */
  figures?: Record<string, FlowFigure>
}

export interface FlowFigure {
  /** The figure's heading on the page and in the modal. */
  title: string
  /** What it shows, for screen readers. */
  label: string
  /** The viewBox width and height. */
  size: [number, number]
  draw: () => string
}
