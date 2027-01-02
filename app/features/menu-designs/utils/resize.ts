import type { DesignSize, DesignThing, MenuDesignContent } from '#shared/contracts/menu-designs'
import { pageHeight, round } from './design'

/**
 * A changed design on another size (D346): things keep their look and their place. A shorter page
 * shrinks everything around its middle; a taller one spreads them down. A band across the whole
 * page stays across it.
 */
export function resized(design: MenuDesignContent, size: DesignSize): MenuDesignContent {
  const before = pageHeight(design.size)
  const after = pageHeight(size)
  const taller = after / before
  const by = Math.min(1, taller)
  const fit = (thing: DesignThing): DesignThing => {
    const across = thing.type === 'shape' && thing.w > 98
    const next = { ...thing, y: round(by < 1 ? thing.y * by : thing.y * taller) }
    if (!across) {
      next.x = round(thing.x * by + 50 * (1 - by))
      next.w = round(thing.w * by)
    }
    if (next.type === 'shape') next.h = round(Math.max(0.1, next.h * (across && next.h > before * 0.98 ? taller : by)))
    if (next.type === 'text' || next.type === 'menu') next.fontSize = round(Math.max(0.1, next.fontSize * by))
    return next
  }
  return { ...design, size, things: design.things.map(fit) }
}
