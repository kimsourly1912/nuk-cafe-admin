import type { DesignThing } from '#shared/contracts/menu-designs'
import { clamp, LIMITS, round } from './design'

/** The canvas's arithmetic (D345): moving with guide lines, resizing and turning. Percents of the page's width. */

/** How tall a thing is drawn (a text's or block's height is its content's), beside its stored fields. */
type Placed = Pick<DesignThing, 'x' | 'y' | 'w'> & { height: number }

export interface Guides { x: number | null, y: number | null }

/** The nearest of `points` to any of `edges`, within `reach`. */
function nearest(points: readonly number[], edges: readonly number[], reach: number) {
  let best: { by: number, at: number } | null = null
  for (const point of points) {
    for (const edge of edges) {
      const by = point - edge
      if (Math.abs(by) < reach && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at: point }
    }
  }
  return best
}

interface MoveOptions { thing: Placed, dx: number, dy: number, others: readonly Pick<Placed, 'x' | 'y' | 'w'>[], height: number, reach: number }

/** Moved by `dx`, `dy`, pulled to the page's middle and the other things' edges; part of it always stays on the page. */
export function moved(options: MoveOptions): { x: number, y: number, guides: Guides } {
  const { thing, dx, dy, others, height, reach } = options
  const x = thing.x + dx
  const y = thing.y + dy
  const alongX = nearest([50, ...others.flatMap(other => [other.x, other.x + other.w / 2, other.x + other.w])], [x, x + thing.w / 2, x + thing.w], reach)
  const alongY = nearest([height / 2, ...others.map(other => other.y)], [y, y + thing.height / 2], reach)
  return {
    x: round(clamp(x + (alongX?.by ?? 0), thing.w * -0.7, 100 - thing.w * 0.3)),
    y: round(clamp(y + (alongY?.by ?? 0), thing.height * -0.7, height - 2)),
    guides: { x: alongX?.at ?? null, y: alongY?.at ?? null },
  }
}

/** Grown or shrunk around its middle, letters and all. */
export function scaled(thing: DesignThing, height: number, by: number): DesignThing {
  const limits = [by, LIMITS.w[1] / thing.w]
  if ('fontSize' in thing) limits.push(LIMITS.fontSize[thing.type][1] / thing.fontSize)
  const least = 'fontSize' in thing ? LIMITS.fontSize[thing.type][0] / thing.fontSize : LIMITS.w[0] / thing.w
  const factor = Math.max(Math.min(...limits), Math.min(1, least), 0.05)
  const next = { ...thing, x: round(thing.x - thing.w * (factor - 1) / 2), y: round(thing.y - height * (factor - 1) / 2), w: round(thing.w * factor) }
  if ('fontSize' in next && 'fontSize' in thing) next.fontSize = round(thing.fontSize * factor)
  if ('h' in next && 'h' in thing) next.h = round(thing.h * factor)
  return next
}

/** A turn in whole degrees, −180 to 180, pulled to every 45°. */
export function turned(degrees: number): number {
  const turn = ((degrees + 540) % 360 + 360) % 360 - 180
  const corner = Math.round(turn / 45) * 45
  return Math.round(Math.abs(turn - corner) < 4 ? corner : turn)
}
