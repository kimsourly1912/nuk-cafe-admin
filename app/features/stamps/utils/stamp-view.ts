import type { StampOffer } from '#shared/contracts/stamps'

export interface StampCardState extends StampOffer {
  stamps: number
  freeDrinks: number
}

export interface StampView {
  /** The green card: a free drink waits. */
  ready: boolean
  /** Stamps drawn on the card. */
  filled: number
  /** The last of them, that the order on screen just gave. */
  fresh: number
  /** More for a free drink. */
  left: number
}

/**
 * What the card draws (D346). A full card turned into a free drink on the server at once, so a free
 * drink waiting is drawn as the full card it came from. Under the order that just gave stamps, the
 * card those went on is drawn instead: the full one when they filled it, else the next one.
 */
export function stampView(card: StampCardState, newStamps = 0): StampView {
  const { goal, stamps, freeDrinks } = card
  const onThisCard = newStamps > 0 && newStamps <= stamps
  const ready = freeDrinks > 0 && !onThisCard
  const filled = ready ? goal : stamps
  // 9 + 3 filled the card with its tenth; the other two are on the next one.
  const fresh = newStamps > 0 ? Math.min(ready ? newStamps - stamps : newStamps, filled) : 0
  return { ready, filled, fresh, left: goal - stamps }
}
