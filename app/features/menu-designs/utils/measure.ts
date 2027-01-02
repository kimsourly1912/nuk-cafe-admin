import { h, render } from 'vue'
import type { AppContext } from 'vue'
import type { DesignFont, MenuDesignContent, PaperMenu } from '#shared/contracts/menu-designs'
import DesignPage from '../components/DesignPage.vue'
import { fontFamily, FONTS, hasKhmer } from './design'
import type { MeasureBlocks } from './layout'
import { indexMenu } from './menu-view'
import type { Measure } from './templates'

/** A list's names have at least this much room, in text sizes, before they wrap. */
const NAME_ROOM = 7
/** One endless word (an address, a typing mistake) doesn't make the whole menu small. */
const ENDLESS = /[\w-]{21,}/

/** Which blocks are too narrow for their text. Words are kept whole while looking, so a word too long sticks out. */
function crampedOnes(blocks: Element[]): boolean[] {
  const names = blocks.map(block => [...block.querySelectorAll<HTMLElement>('.block-title, .row-name, .card-name')].filter(name => !ENDLESS.test(name.textContent)))
  const all = names.flat()
  for (const name of all) name.style.overflowWrap = 'normal'
  const text = document.createRange()
  const cramped = names.map(list => list.some((name) => {
    // Not `scrollWidth`: it is whole pixels, and half a pixel too wide already breaks a word.
    text.selectNodeContents(name)
    if (text.getBoundingClientRect().width > name.getBoundingClientRect().width + 0.05) return true
    if (!name.classList.contains('row-name')) return false
    const size = Number.parseFloat(getComputedStyle(name).fontSize)
    const room = name.clientWidth + (name.nextElementSibling?.clientWidth ?? 0)
    return room < NAME_ROOM * size && name.clientHeight > 2 * size
  }))
  for (const name of all) name.style.overflowWrap = ''
  return cramped
}

/** Runs `use` with a browser that measures: the page's own component, drawn out of sight. Fonts must be loaded. */
export function withMeasure<T>(menu: PaperMenu, appContext: AppContext, use: (measure: Measure) => T): T {
  const index = indexMenu(menu)
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:-9999px;top:0;width:1000px;visibility:hidden;contain:layout style'
  box.setAttribute('aria-hidden', 'true')
  document.body.append(box)

  const blocks: MeasureBlocks = (wanted) => {
    const design: MenuDesignContent = { size: 'a4', palette: 'coffee', background: '#ffffff', template: 'classic', untouched: true, things: wanted.map((block, i) => ({ ...block, x: 0, y: 0, turn: 0, id: `t${i}` })) }
    const page = h(DesignPage, { design, index, qr: null })
    page.appContext = appContext
    render(page, box)
    const blocksDrawn = [...box.querySelectorAll('[data-thing]')]
    const cramped = crampedOnes(blocksDrawn)
    return blocksDrawn.map((thing, at) => {
      const { top, bottom } = thing.getBoundingClientRect()
      const lines: { itemIds: string[], top: number }[] = []
      for (const item of thing.querySelectorAll<HTMLElement>('[data-item]')) {
        const at = item.getBoundingClientRect().top
        const line = lines.at(-1)
        if (line && Math.abs(line.top - at) < 1) line.itemIds.push(item.dataset.item!)
        else lines.push({ itemIds: [item.dataset.item!], top: at })
      }
      return {
        cramped: cramped[at],
        head: ((lines[0]?.top ?? bottom) - top) / 10,
        lines: lines.map((line, i) => ({ itemIds: line.itemIds, height: ((lines[i + 1]?.top ?? bottom) - line.top) / 10 })),
      }
    })
  }

  const context = document.createElement('canvas').getContext('2d')
  const lineWidth = (text: string, font: DesignFont, bold: boolean) => {
    if (!context) return text.length * (hasKhmer(text) ? 0.7 : 0.6)
    context.font = `${bold || FONTS[font].alwaysBold ? 700 : font === 'tall' ? 500 : 400} 100px ${fontFamily(font)}`
    return context.measureText(text).width / 100
  }

  try {
    return use({ blocks, lineWidth })
  }
  finally {
    render(null, box)
    box.remove()
  }
}
