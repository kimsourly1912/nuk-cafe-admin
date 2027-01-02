import type { DesignFont, MenuDesignContent, MenuThing, PaperItem, PaperMenu } from '#shared/contracts/menu-designs'
import type { MeasureBlocks } from '../utils/layout'
import type { Measure } from '../utils/templates'

const LONG = 'Brown Sugar Boba Milk Tea With Extra Cheese Foam And Salted Caramel'

/** A menu of `count` items over a few categories, some with long names, some with sizes, every second one with a photo. */
export function menuOf(count: number): PaperMenu {
  const categories = count ? Math.min(6, Math.ceil(count / 8)) : 0
  const items = Array.from({ length: count }, (_, i): PaperItem => ({
    id: `item-${i}`,
    name: i % 9 === 4 ? `${LONG} ${i}` : `Coffee number ${i}`,
    image: i % 2 ? null : { card: `/images/${i}-card.webp`, detail: `/images/${i}.webp`, detailSmall: null, placeholder: null },
    prices: i % 3 ? [{ label: 'Small', priceMinor: 250 }, { label: 'Large', priceMinor: 300 }] : [{ label: '', priceMinor: 200 }],
  }))
  return { categories: Array.from({ length: categories }, (_, c) => ({ id: `category-${c}`, name: `Category ${c}`, items: items.filter((_, i) => i % categories === c) })) }
}

/** A browser that counts letters: a line holds as many as its width allows, and rows are as tall as their lines or photo. */
export function countingMeasure(menu: PaperMenu): Measure {
  const all = new Map(menu.categories.flatMap(category => category.items.map(item => [item.id, item])))
  const blocks: MeasureBlocks = wanted => wanted.map((block) => {
    const { fontSize, w, columns } = block
    const linesIn = (text: string, width: number) => Math.max(1, Math.ceil(text.length * 0.55 * fontSize / Math.max(width, fontSize)))
    const rows: Measured['lines'] = []
    const across = block.layout === 'pictures' ? columns : 1
    for (let i = 0; i < block.itemIds.length; i += across) {
      const itemIds = block.itemIds.slice(i, i + across)
      const heights = itemIds.map((id) => {
        const item = all.get(id)!
        const photo = block.showPhotos && item.image
        if (block.layout === 'pictures') {
          const cell = (w - 0.8 * fontSize * (across - 1)) / across
          return (photo ? cell + 0.35 * fontSize : 0) + (linesIn(item.name, cell) + 1) * 1.25 * fontSize + 0.9 * fontSize
        }
        return Math.max(photo ? 2.1 * fontSize : 0, linesIn(item.name, w - 8 * fontSize) * 1.3 * fontSize) + 0.48 * fontSize
      })
      rows.push({ itemIds, height: Math.max(...heights) })
    }
    return { head: block.showTitle ? 2.6 * fontSize : 0, lines: rows }
  })
  return { blocks, lineWidth: (text: string, _font: DesignFont) => text.length * 0.55 }
}
type Measured = ReturnType<MeasureBlocks>[number]

export const menuBlocks = (design: MenuDesignContent) => design.things.filter((thing): thing is MenuThing => thing.type === 'menu')
