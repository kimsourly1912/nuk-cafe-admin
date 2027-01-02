/**
 * Rows of the customer's order that come and go (D345): a removed row folds away in 200 ms and one
 * taken back unfolds, so what is under it follows; the only motion that isn't just transform and
 * opacity. Bind the result to a `<TransitionGroup>` or `<Transition>`; the padding belongs to the row
 * itself. Fades only for someone who asks for less motion. The first render never
 * animates, nor does an order only being read from storage.
 *
 * @example
 * <TransitionGroup tag="ul" v-bind="fold">…</TransitionGroup>
 */
export function useFoldTransition() {
  function play(element: Element, opening: boolean, done: () => void) {
    if (!(element instanceof HTMLElement)) return done()
    const { paddingTop, paddingBottom } = getComputedStyle(element)
    const full = { height: `${element.offsetHeight}px`, paddingTop, paddingBottom, opacity: 1 }
    const folded = lessMotion() ? { ...full, opacity: 0 } : { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }
    element.style.overflow = 'clip'
    const animation = element.animate(opening ? [folded, full] : [full, folded], { duration: opening ? 260 : 200, easing: GLIDE, fill: opening ? 'none' : 'forwards' })
    animation.onfinish = () => {
      element.style.overflow = ''
      done()
    }
    animation.oncancel = done
  }

  return {
    css: false,
    onEnter: (element: Element, done: () => void) => (personActed() ? play(element, true, done) : done()),
    onLeave: (element: Element, done: () => void) => {
      // Going: no longer read out, and a second tap does nothing.
      element.setAttribute('aria-hidden', 'true')
      if (element instanceof HTMLElement) element.inert = true
      play(element, false, done)
    },
  }
}
