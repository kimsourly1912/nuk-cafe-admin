import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, deleteAtVersion, idempotent, idSchema, nameSchema, pathIdParam, versionSchema, withPath } from './common'
import { menuImageSchema } from './media'

/**
 * Menu Studio (`/api/c/{slug}/admin/menu-designs`, D346): menus, posters and posts an owner lays out
 * on a free canvas and downloads. One strict schema checks a design in the app and on the server:
 * every key is known, every number has a range, every choice comes from a list here.
 *
 * - **Lengths** are percents of the page's width, so one design prints at any size.
 * - **Colors** are one of the palette's three (`'1'`, `'2'`, `'3'`) or `#rrggbb`.
 * - **The menu** is never copied in: a block holds category and item ids and how it looks. Names,
 *   prices and photos are read from the cafe's menu each time the page is drawn.
 * - Text is plain text: no HTML, SVG or address is ever stored as anything else.
 */

export const DESIGN_SCHEMA_VERSION = 1
export const MAX_MENU_DESIGNS = 50
export const DESIGN_NAME_MAX = 60
export const DESIGN_THINGS_MAX = 150
export const DESIGN_TEXT_MAX = 300
/** Items one menu block may list. */
export const DESIGN_BLOCK_ITEMS_MAX = 300
/** A design as JSON, in bytes. */
export const DESIGN_MAX_BYTES = 64 * 1024
/** A create or save request: the design, and room for its name, ids and version. A larger design still gets the schema's answer. */
export const DESIGN_MAX_BODY_BYTES = 96 * 1024

export const DESIGN_SIZES = ['a4', 'a4-wide', 'a3', 'a5', 'square', 'story'] as const
export type DesignSize = typeof DESIGN_SIZES[number]

export const DESIGN_PALETTES = ['coffee', 'green', 'blue', 'berry', 'black'] as const
export type DesignPalette = typeof DESIGN_PALETTES[number]

export const DESIGN_TEMPLATES = ['classic', 'pictures', 'board', 'simple', 'folded', 'offer'] as const
export type DesignTemplate = typeof DESIGN_TEMPLATES[number]

export const DESIGN_FONTS = ['serif', 'bold', 'tall', 'hand', 'plain', 'khmer'] as const
export type DesignFont = typeof DESIGN_FONTS[number]

export const DESIGN_SHAPES = ['box', 'circle'] as const

/** `cup` and `iced` are drawn without a circle behind them: the templates use them. */
export const DESIGN_STICKERS = ['new', 'best-seller', 'try-me', 'latte', 'iced-coffee', 'matcha', 'frappe', 'croissant', 'percent-off', 'cup', 'iced'] as const
export type DesignSticker = typeof DESIGN_STICKERS[number]

const number = (min: number, max: number) => v.pipe(v.number(), v.finite(), v.minValue(min), v.maxValue(max))

const colorSchema = v.union([v.picklist(['1', '2', '3']), v.pipe(v.string(), v.regex(/^#[0-9a-f]{6}$/, 'Must be a palette color or #rrggbb'))], 'Must be a palette color or #rrggbb')
/** A color, or none at all (a shape's fill or border). */
const paintSchema = v.union([v.literal('none'), colorSchema], 'Must be a color or none')

/** Where a thing is and what every thing has. Later in the list is nearer the front. */
const placed = {
  id: v.pipe(v.string(), v.regex(/^[a-z0-9]{1,12}$/, 'Must be a short id')),
  x: number(-300, 400),
  y: number(-600, 800),
  w: number(0.2, 400),
  /** Degrees, clockwise. */
  turn: number(-180, 180),
  opacity: number(0.1, 1),
  locked: v.boolean(),
}

export const textThingSchema = v.strictObject({
  ...placed,
  type: v.literal('text'),
  text: v.pipe(v.string(), v.maxLength(DESIGN_TEXT_MAX, `Max ${DESIGN_TEXT_MAX} characters`)),
  fontSize: number(0.1, 100),
  font: v.picklist(DESIGN_FONTS),
  color: colorSchema,
  align: v.picklist(['left', 'center', 'right']),
  bold: v.boolean(),
})
export type TextThing = v.InferOutput<typeof textThingSchema>

export const shapeThingSchema = v.strictObject({
  ...placed,
  type: v.literal('shape'),
  shape: v.picklist(DESIGN_SHAPES),
  h: number(0.1, 800),
  fill: paintSchema,
  border: paintSchema,
  borderWidth: number(0, 10),
  radius: number(0, 50),
})
export type ShapeThing = v.InferOutput<typeof shapeThingSchema>

/** The branch's menu as a QR code; its address is never stored. */
export const qrThingSchema = v.strictObject({ ...placed, type: v.literal('qr') })
export type QrThing = v.InferOutput<typeof qrThingSchema>

export const stickerThingSchema = v.strictObject({ ...placed, type: v.literal('sticker'), sticker: v.picklist(DESIGN_STICKERS) })
export type StickerThing = v.InferOutput<typeof stickerThingSchema>

/** One item's photo, square, with round corners (`radius` 50: a circle). Nothing is drawn without a photo. */
export const photoThingSchema = v.strictObject({ ...placed, type: v.literal('photo'), itemId: idSchema, radius: number(0, 50) })
export type PhotoThing = v.InferOutput<typeof photoThingSchema>

export const menuThingSchema = v.strictObject({
  ...placed,
  type: v.literal('menu'),
  /** Its name is the block's title. */
  categoryId: idSchema,
  /** The items shown, in order. */
  itemIds: v.pipe(v.array(idSchema), v.maxLength(DESIGN_BLOCK_ITEMS_MAX)),
  /** The ones with a "Best seller" label. */
  bestItemIds: v.pipe(v.array(idSchema), v.maxLength(DESIGN_BLOCK_ITEMS_MAX)),
  layout: v.picklist(['list', 'pictures']),
  columns: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(8)),
  fontSize: number(0.1, 50),
  titleFont: v.picklist(DESIGN_FONTS),
  itemFont: v.picklist(DESIGN_FONTS),
  titleColor: colorSchema,
  nameColor: colorSchema,
  priceColor: colorSchema,
  showTitle: v.boolean(),
  showPhotos: v.boolean(),
  /** Every size with its price; off: one price, "from" the lowest. */
  showSizes: v.boolean(),
  showDots: v.boolean(),
})
export type MenuThing = v.InferOutput<typeof menuThingSchema>

export const designThingSchema = v.variant('type', [textThingSchema, shapeThingSchema, qrThingSchema, stickerThingSchema, photoThingSchema, menuThingSchema])
export type DesignThing = v.InferOutput<typeof designThingSchema>

export const designBytes = (design: unknown) => new TextEncoder().encode(JSON.stringify(design)).length

export const menuDesignContentSchema = v.pipe(
  v.strictObject({
    size: v.picklist(DESIGN_SIZES),
    palette: v.picklist(DESIGN_PALETTES),
    background: colorSchema,
    /** The template it started from. */
    template: v.picklist(DESIGN_TEMPLATES),
    /** Nothing was changed since the template filled it: another size fills it again. */
    untouched: v.boolean(),
    things: v.pipe(v.array(designThingSchema), v.maxLength(DESIGN_THINGS_MAX, `At most ${DESIGN_THINGS_MAX} things fit in a design`)),
  }),
  v.check(design => new Set(design.things.map(thing => thing.id)).size === design.things.length, 'Every thing needs its own id'),
  v.check(design => designBytes(design) <= DESIGN_MAX_BYTES, 'This design is too large. Remove some things.'),
)
export type MenuDesignContent = v.InferOutput<typeof menuDesignContentSchema>

const designName = nameSchema(DESIGN_NAME_MAX, 'Name')

export const createMenuDesignSchema = v.strictObject({
  name: designName,
  /** Whose menu the QR code opens, and whose address the templates print. */
  branchId: idSchema,
  design: menuDesignContentSchema,
  /** "Save as a copy" after a conflict: items that design names may stay though they're gone from the menu. */
  copyOf: v.optional(idSchema),
})
export type CreateMenuDesignInput = v.InferOutput<typeof createMenuDesignSchema>

export const saveMenuDesignSchema = v.strictObject({ branchId: idSchema, design: menuDesignContentSchema, version: versionSchema })
export type SaveMenuDesignInput = v.InferOutput<typeof saveMenuDesignSchema>

export const renameMenuDesignSchema = v.strictObject({ name: designName, version: versionSchema })
export type RenameMenuDesignInput = v.InferOutput<typeof renameMenuDesignSchema>

export const copyMenuDesignSchema = v.strictObject({ name: designName, version: versionSchema })
export type CopyMenuDesignInput = v.InferOutput<typeof copyMenuDesignSchema>

// --- Answers ---

const summaryEntries = {
  id: v.string(),
  name: v.string(),
  branchId: v.string(),
  branchName: v.string(),
  size: v.picklist(DESIGN_SIZES),
  palette: v.picklist(DESIGN_PALETTES),
  template: v.picklist(DESIGN_TEMPLATES),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
}

/** A design on the list: never its content. */
export const menuDesignSummarySchema = v.object(summaryEntries)
export type MenuDesignSummary = v.InferOutput<typeof menuDesignSummarySchema>

export const menuDesignSchema = v.object({ ...summaryEntries, design: menuDesignContentSchema })
export type MenuDesign = v.InferOutput<typeof menuDesignSchema>

/**
 * The cafe's menu as paper shows it: published items in active categories, whatever the time of
 * day, at their normal price. Sold-out items are in it: paper outlives a sold-out day.
 */
export const paperMenuSchema = v.object({
  categories: v.array(v.object({
    id: v.string(),
    name: v.string(),
    items: v.array(v.object({
      id: v.string(),
      name: v.string(),
      image: v.nullable(menuImageSchema),
      /** At least one. Only the choices that change the price are named: `''` when none does. */
      prices: v.array(v.object({ label: v.string(), priceMinor: v.number() })),
    })),
  })),
})
export type PaperMenu = v.InferOutput<typeof paperMenuSchema>
export type PaperCategory = PaperMenu['categories'][number]
export type PaperItem = PaperCategory['items'][number]

// --- Contract ---

const TAGS = ['Menu designs']
const cafePath = { slug: cafeSlugParam }
const designPath = { slug: cafeSlugParam, designId: pathIdParam }
const DESIGNS = '/c/{slug}/admin/menu-designs'
const DESIGN = `${DESIGNS}/{designId}`
const LARGE = `The design is at most ${DESIGN_MAX_BYTES / 1024} KB and ${DESIGN_THINGS_MAX} things. 422 \`DESIGN_TARGET_NOT_AVAILABLE\` for a branch, category or item that isn't this cafe's.`

export const adminMenuDesignsContract = {
  list: oc
    .route({ method: 'GET', path: DESIGNS, tags: TAGS, summary: 'The cafe\'s designs, last changed first, without their content' })
    .input(v.object(cafePath))
    .output(v.array(menuDesignSummarySchema)),
  menu: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/paper', tags: TAGS, summary: 'The menu as paper shows it', description: 'Every published item at its normal price, without availability by time, promotions or sold out.' })
    .input(v.object(cafePath))
    .output(paperMenuSchema),
  get: oc
    .route({ method: 'GET', path: DESIGN, tags: TAGS, summary: 'One design with its content' })
    .input(v.object(designPath))
    .output(menuDesignSchema),
  create: idempotent({ method: 'POST', path: DESIGNS, tags: TAGS, summary: 'Add a design', description: `${LARGE} 409 \`DESIGN_LIMIT\` past ${MAX_MENU_DESIGNS} designs.`, successStatus: 201 })
    .input(withPath(cafePath, createMenuDesignSchema))
    .output(menuDesignSchema),
  save: oc
    .route({ method: 'PUT', path: DESIGN, tags: TAGS, summary: 'Save a design from the version read', description: `${LARGE} 409 \`VERSION_CONFLICT\` when stale.` })
    .input(withPath(designPath, saveMenuDesignSchema))
    .output(menuDesignSummarySchema),
  rename: oc
    .route({ method: 'PUT', path: `${DESIGN}/name`, tags: TAGS, summary: 'Rename a design' })
    .input(withPath(designPath, renameMenuDesignSchema))
    .output(menuDesignSummarySchema),
  copy: idempotent({ method: 'POST', path: `${DESIGN}/copy`, tags: TAGS, summary: 'Copy a design from the version read', description: `409 \`DESIGN_LIMIT\` past ${MAX_MENU_DESIGNS} designs.`, successStatus: 201 })
    .input(withPath(designPath, copyMenuDesignSchema))
    .output(menuDesignSummarySchema),
  delete: oc
    .route({ method: 'DELETE', path: DESIGN, tags: TAGS, summary: 'Delete a design', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(designPath))
    .output(v.undefined()),
}
