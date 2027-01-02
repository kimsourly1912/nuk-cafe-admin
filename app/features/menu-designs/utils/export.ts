import { h, render } from 'vue'
import type { AppContext } from 'vue'
import type { DesignSize, MenuDesignContent } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import DesignPage from '../components/DesignPage.vue'
import pageStyles from '../components/design-page.css?inline'
import { pageHeight, pixelsAt, SIZES } from './design'
import { FONT_FILES } from './fonts'
import type { PaperIndex } from './menu-view'
import { pdfOf } from './pdf'

/**
 * A design as a file, made in the browser (D346): the page's own HTML, with its styles, fonts and
 * photos written into it, inside an SVG picture that is drawn on a canvas. So the file is what the
 * editor shows: nothing draws the page a second way.
 */

export type FileKind = 'pdf' | 'png' | 'jpg'

/** Photos that couldn't be loaded, by the item's name. The person may go on without them. */
export class PhotosMissing extends Error {
  constructor(readonly names: string[]) {
    super('Some photos could not be loaded')
  }
}
/** This device can't hold the picture, not even the smaller one. */
export class PictureTooLarge extends Error {}

export interface ExportOptions {
  design: MenuDesignContent
  index: PaperIndex
  qr: QrImage | null
  appContext: AppContext
  kind: FileKind
  /** Leave out the photos that don't load instead of stopping. */
  withoutMissingPhotos?: boolean
}
export interface MadeFile { blob: Blob, /** Smaller than asked: what the device could hold. */ dpi?: number }

const SHARP = 300
const SMALLER = 200

/** The pictures to try, in pixels, the sharpest first. */
export function picturesFor(size: DesignSize, kind: FileKind): { width: number, height: number, dpi: number }[] {
  const { widthMm, heightMm, pictureWidth, social } = SIZES[size]
  if (social && kind !== 'pdf') return [{ width: pictureWidth, height: Math.round(pictureWidth * heightMm / widthMm), dpi: SHARP }]
  return [SHARP, SMALLER].map(dpi => ({ width: pixelsAt(widthMm, dpi), height: pixelsAt(heightMm, dpi), dpi }))
}

export async function makeFile(options: ExportOptions): Promise<MadeFile> {
  const { design, kind } = options
  const picture = await pagePicture(options)
  for (const { width, height, dpi } of picturesFor(design.size, kind)) {
    const canvas = document.createElement('canvas')
    try {
      const blob = await drawnAs(canvas, picture, { width, height }, design.size, kind)
      if (blob) return { blob, ...(dpi < SHARP && { dpi }) }
    }
    finally {
      // Freed now, not at the next garbage collection: an A3 page is 70 MB.
      canvas.width = 0
      canvas.height = 0
    }
  }
  throw new PictureTooLarge()
}

async function drawnAs(canvas: HTMLCanvasElement, picture: HTMLImageElement, to: { width: number, height: number }, size: DesignSize, kind: FileKind): Promise<Blob | null> {
  const { width, height } = to
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  try {
    context.drawImage(picture, 0, 0, width, height)
    // Past a device's limit a canvas stays empty without an error: its last pixel tells.
    if (context.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) return null
  }
  catch {
    return null
  }
  if (kind !== 'pdf') return toBlob(canvas, kind === 'png' ? 'image/png' : 'image/jpeg', 0.92)
  const jpeg = await toBlob(canvas, 'image/jpeg', 0.93)
  if (!jpeg) return null
  const { widthMm, heightMm } = SIZES[size]
  return new Blob([pdfOf({ jpeg: new Uint8Array(await jpeg.arrayBuffer()), width, height, widthMm, heightMm })], { type: 'application/pdf' })
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality))

// --- The page as an SVG picture ---

const XHTML = 'http://www.w3.org/1999/xhtml'
/** Characters XML can't hold, which a pasted text can. */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g

async function pagePicture(options: ExportOptions): Promise<HTMLImageElement> {
  const { design, index, qr, appContext } = options
  const box = document.createElement('div')
  const page = h(DesignPage, { design, index, qr })
  page.appContext = appContext
  render(page, box)
  try {
    const photos = await inlinePhotos(box, options.withoutMissingPhotos ?? false)
    const height = pageHeight(design.size) * 10
    const styles = `${await fontStyles()}\n${pageStyles}`
    const picture = await svgPicture(box.firstElementChild!, styles, height)
    // The same page with its photos hidden: a drawing that looks like it has no photos yet.
    const bare = photos.length ? await svgPicture(box.firstElementChild!, `${styles}\n.menu-page img { visibility: hidden }`, height) : null
    if (!await settled(picture, bare, height / 1000) && !options.withoutMissingPhotos) throw new PhotosMissing(photos)
    return picture
  }
  finally {
    render(null, box)
  }
}

async function svgPicture(page: Element, styles: string, height: number): Promise<HTMLImageElement> {
  const style = document.createElementNS(XHTML, 'style')
  style.textContent = styles
  const body = document.createElementNS(XHTML, 'div')
  body.append(style, page.cloneNode(true))
  const markup = new XMLSerializer().serializeToString(body).replace(NOT_XML, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${height}" viewBox="0 0 1000 ${height}"><foreignObject width="1000" height="${height}">${markup}</foreignObject></svg>`
  const picture = new Image()
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.toWellFormed?.() ?? svg)}`
  await picture.decode()
  return picture
}

/**
 * Safari says an SVG picture is ready before the fonts and photos inside it are: the first drawing
 * lacks them. So it is drawn small until two drawings in a row are the same and the photos are in
 * them. `false`: the photos never came.
 */
async function settled(picture: HTMLImageElement, bare: HTMLImageElement | null, ratio: number): Promise<boolean> {
  const canvas = document.createElement('canvas')
  canvas.width = 300
  canvas.height = Math.round(300 * ratio)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return true
  const drawn = (image: HTMLImageElement) => {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL()
  }
  let before = ''
  for (let round = 0; round < 20; round++) {
    await new Promise(resolve => setTimeout(resolve, 120))
    const now = drawn(picture)
    const withPhotos = !bare || now !== drawn(bare)
    if (round > 1 && now === before && withPhotos) return true
    before = now
  }
  return !bare || before !== drawn(bare)
}

/** Every photo's bytes in place of its address: an SVG picture may load nothing from outside. Answers the names of those in it. */
async function inlinePhotos(box: HTMLElement, leaveOut: boolean): Promise<string[]> {
  const loaded = new Map<string, Promise<string | null>>()
  const missing = new Set<string>()
  const present = new Set<string>()
  await Promise.all([...box.querySelectorAll('img')].map(async (image) => {
    const address = image.getAttribute('src') ?? ''
    if (!loaded.has(address)) loaded.set(address, fetchPhoto(address))
    const bytes = await loaded.get(address)
    if (bytes) {
      present.add(image.alt)
      image.setAttribute('src', bytes)
      // Safari decodes a picture inside an SVG picture later, and never draws it on a canvas.
      image.setAttribute('decoding', 'sync')
    }
    else {
      missing.add(image.alt)
      image.remove()
    }
  }))
  if (missing.size && !leaveOut) throw new PhotosMissing([...missing])
  return [...present]
}

async function fetchPhoto(address: string): Promise<string | null> {
  try {
    const response = await fetch(address)
    const blob = await response.blob()
    return response.ok && blob.type.startsWith('image/') ? await dataUrl(blob) : null
  }
  catch {
    return null
  }
}

let fonts: Promise<string> | undefined
function fontStyles(): Promise<string> {
  fonts ??= Promise.all(FONT_FILES.map(async ({ family, weight, url }) => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`The font ${family} could not be loaded`)
    return `@font-face{font-family:'${family}';font-weight:${weight};src:url("${await dataUrl(await response.blob())}") format("woff2")}`
  })).then(rules => rules.join('\n'), (error: unknown) => {
    fonts = undefined
    throw error
  })
  return fonts
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'))
  reader.readAsDataURL(blob)
})

/** "Summer menu" → "summer-menu-a4.pdf": any script's letters, and nothing a file system refuses. */
export function fileName(name: string, size: DesignSize, kind: FileKind): string {
  const words = name.toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
  return `${words || 'menu'}-${size}.${kind}`
}

export function saveFile(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  // The browser reads it after this returns.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
