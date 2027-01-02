/**
 * Pure helpers of the shared bottom action bar (`BottomActionBar`, D78).
 */

/** Input types that open no on-screen keyboard. */
const NO_KEYBOARD_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/** The part of an element this check needs (a DOM `Element`, or a stand-in in tests). */
export interface FocusTarget {
  tagName: string
  isContentEditable?: boolean
  getAttribute: (name: string) => string | null
}

/**
 * Whether focusing `element` brings up an on-screen keyboard: a text-like input, a textarea, an
 * editable element, or a segment of a date/time field (`role="spinbutton"`, which takes digits).
 * While one is focused, a bar pinned to the bottom of a phone screen steps aside (responsive-layout §6).
 */
export function isTextEntry(element: FocusTarget | null | undefined): boolean {
  if (!element) return false
  const tag = element.tagName.toLowerCase()
  if (tag === 'textarea') return true
  if (tag === 'input') return !NO_KEYBOARD_INPUTS.has((element.getAttribute('type') ?? 'text').toLowerCase())
  if (element.isContentEditable) return true
  return element.getAttribute('role') === 'spinbutton'
}

/** One scroll container's own inline padding, and what each bar at its end needs. */
interface BottomRoom { padding: string, scrollPadding: string, bars: Map<string, number> }
const rooms = new WeakMap<HTMLElement, BottomRoom>()

/**
 * Makes room at the end of a scroll container for an action bar fixed over it, so the last content is
 * never under it. Bars that take over from each other may come and go in any order; the container's
 * own padding returns with the last one. `null`: the bar is gone.
 *
 * The page's own padding is only the navigation's room, which is CSS (`--bottom-nav` in tailwind.css,
 * D341) and comes and goes after the bar: it stays that variable, never a copy of what it is now
 * (D348). Another container's own padding is a length of its width class: `BottomActionBar` asks
 * again when that changes.
 */
export function setBottomRoom(container: HTMLElement, bar: string, height: number | null) {
  let room = rooms.get(container)
  if (!room) {
    if (height === null) return
    room = { padding: container.style.paddingBottom, scrollPadding: container.style.scrollPaddingBottom, bars: new Map() }
    rooms.set(container, room)
  }
  if (height === null) room.bars.delete(bar)
  else room.bars.set(bar, height)

  container.style.paddingBottom = room.padding
  container.style.scrollPaddingBottom = room.scrollPadding
  if (!room.bars.size) {
    rooms.delete(container)
    return
  }
  const total = [...room.bars.values()].reduce((sum, value) => sum + value, 0)
  // The container's own padding (Nuxt UI's, per width) plus the bars.
  const own = container.tagName === 'HTML' ? 'var(--bottom-nav, 0px)' : getComputedStyle(container).paddingBottom
  container.style.paddingBottom = `calc(${own} + ${total}px)`
  container.style.scrollPaddingBottom = `calc(var(--bottom-nav, 0px) + ${total}px)`
}
