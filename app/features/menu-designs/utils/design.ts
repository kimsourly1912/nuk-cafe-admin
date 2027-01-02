import type { DesignFont, DesignPalette, DesignSize, DesignTemplate, DesignThing, MenuDesignContent, MenuThing } from '#shared/contracts/menu-designs'

/**
 * What a design's choices mean on screen (D345): sizes, palettes, letters. The lists themselves are
 * the contract's (`#shared/contracts/menu-designs`); here each gets its label and its look.
 *
 * Every length is a percent of the page's width, so a page's height is `pageHeight(size)` percent.
 */

interface SizeInfo {
  label: string
  hint: string
  /** What the PDF and Print use. */
  widthMm: number
  heightMm: number
  /** A PNG or JPG's width: 300 dpi for paper, the networks' own size for a post. */
  pictureWidth: number
  /** Shown on a phone, not printed: one category in large letters, not the whole menu. */
  social?: boolean
}

/** Pixels for a width in millimeters. */
export const pixelsAt = (mm: number, dpi: number) => Math.round(mm / 25.4 * dpi)

const paper = (label: string, hint: string, widthMm: number, heightMm: number): SizeInfo => ({ label, hint, widthMm, heightMm, pictureWidth: pixelsAt(widthMm, 300) })

export const SIZES: Record<DesignSize, SizeInfo> = {
  'a4': paper('A4 paper', 'Menu on a table', 210, 297),
  'a4-wide': paper('A4 wide', 'To fold, or a counter', 297, 210),
  'a3': paper('A3 poster', 'For the wall', 297, 420),
  'a5': paper('A5 flyer', 'Half of A4', 148, 210),
  'square': { label: 'Square post', hint: 'Facebook, Instagram', widthMm: 210, heightMm: 210, pictureWidth: 1080, social: true },
  'story': { label: 'Story', hint: 'Full phone screen', widthMm: 210, heightMm: 210 * 16 / 9, pictureWidth: 1080, social: true },
}

/** The page's height, in percents of its width. */
export const pageHeight = (size: DesignSize) => 100 * SIZES[size].heightMm / SIZES[size].widthMm

/**
 * The smallest letters a template uses: 2 mm tall capitals (70 % of the font's size) on paper, and
 * what a phone shows well on a post.
 */
export function smallestText(size: DesignSize): number {
  const { social, widthMm } = SIZES[size]
  return social ? 2.2 : Math.ceil(2 / 0.7 / widthMm * 100 * 1000) / 1000
}

/** Each palette's three colors: strong, soft, bright. */
export const PALETTES: Record<DesignPalette, { label: string, colors: Record<'1' | '2' | '3', string> }> = {
  coffee: { label: 'Coffee', colors: { 1: '#78350f', 2: '#f3e1cd', 3: '#fbbf24' } },
  green: { label: 'Green', colors: { 1: '#14532d', 2: '#d9eadb', 3: '#86efac' } },
  blue: { label: 'Blue', colors: { 1: '#1e3a8a', 2: '#dbe4f7', 3: '#93c5fd' } },
  berry: { label: 'Berry', colors: { 1: '#831843', 2: '#f6dbe7', 3: '#f9a8d4' } },
  black: { label: 'Black', colors: { 1: '#292524', 2: '#e7e5e4', 3: '#fafaf9' } },
}

/** The colors offered beside the palette's three. */
export const PLAIN_COLORS = [
  { value: '#1c1917', label: 'Ink' },
  { value: '#44403c', label: 'Gray' },
  { value: '#ffffff', label: 'White' },
  { value: '#fbf6ec', label: 'Cream' },
  { value: '#b91c1c', label: 'Red' },
] as const

/** A stored color (`'1'`, `#rrggbb` or `none`) as CSS. */
export function cssColor(color: string, palette: DesignPalette): string {
  if (color === 'none') return 'transparent'
  return color === '1' || color === '2' || color === '3' ? PALETTES[palette].colors[color] : color
}

/** Dark words on a light color, white ones on a dark one (WCAG's luminance, the even point). */
export function wordsOn(hex: string): string {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.179 ? '#1c1917' : '#ffffff'
}

/** The color of new words on this page: the palette's own, or white where the page is dark. */
export const inkOn = (design: Pick<MenuDesignContent, 'background' | 'palette'>): string =>
  (wordsOn(cssColor(design.background, design.palette)) === '#ffffff' ? '#ffffff' : '1')

/**
 * The letters (self-hosted in `fonts/`, loaded by `utils/fonts.ts` under names of their own). Khmer
 * text in any of them falls to the Khmer font. `bold`: the only weight this one has here.
 */
export const FONTS: Record<DesignFont, { label: string, family: string, alwaysBold?: boolean }> = {
  serif: { label: 'Elegant', family: 'Menu Serif' },
  bold: { label: 'Friendly', family: 'Menu Friendly', alwaysBold: true },
  tall: { label: 'Tall', family: 'Menu Tall' },
  hand: { label: 'Hand', family: 'Menu Hand' },
  plain: { label: 'Simple', family: 'Menu Simple' },
  khmer: { label: 'ខ្មែរ', family: 'Menu Khmer' },
}
export const fontFamily = (font: DesignFont) => `'${FONTS[font].family}', 'Menu Simple', 'Menu Khmer', sans-serif`
/** Khmer stacks its vowels and feet above and below the line, so it needs a taller one. */
export const hasKhmer = (text: string) => /\p{Script=Khmer}/u.test(text)

export const TEMPLATES: Record<DesignTemplate, { label: string, icon: string }> = {
  classic: { label: 'Classic', icon: 'i-lucide-coffee' },
  pictures: { label: 'Pictures', icon: 'i-lucide-images' },
  board: { label: 'Board', icon: 'i-lucide-presentation' },
  simple: { label: 'Simple', icon: 'i-lucide-align-left' },
  folded: { label: 'Folded', icon: 'i-lucide-book-open' },
  offer: { label: 'Offer', icon: 'i-lucide-badge-percent' },
}

/** Three decimals: finer than any printer, and a short design. */
export const round = (value: number) => Math.round(value * 1000) / 1000
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The ranges the contract allows, for the controls and the gestures. */
export const LIMITS = { w: [1, 300], h: [0.1, 600], fontSize: { text: [0.5, 60], menu: [0.5, 30] } } as const

/** The first free id: `t1`, `t2`… Ids are only for telling things apart. */
export function nextId(things: readonly DesignThing[]): string {
  const taken = new Set(things.map(thing => thing.id))
  let number = things.length + 1
  while (taken.has(`t${number}`)) number++
  return `t${number}`
}

/** The design with one thing changed; everything else keeps its identity, so only that one draws again. */
export function withThing(design: MenuDesignContent, id: string, change: (thing: DesignThing) => DesignThing): MenuDesignContent {
  return { ...design, things: design.things.map(thing => (thing.id === id ? change(thing) : thing)) }
}

/** A menu block for a category or one item, as the Menu panel adds it. */
export function menuBlock(categoryId: string, itemIds: string[], change: Partial<MenuThing> = {}): Omit<MenuThing, 'id'> {
  return {
    type: 'menu', x: 8, y: 40, w: 42, turn: 0, opacity: 1, locked: false,
    categoryId, itemIds, bestItemIds: [],
    layout: 'list', columns: 1, fontSize: 1.6, titleFont: 'serif', itemFont: 'plain',
    titleColor: '1', nameColor: '#1c1917', priceColor: '1',
    showTitle: true, showPhotos: true, showSizes: true, showDots: true,
    ...change,
  }
}
