/**
 * Changing screen on the customer's site (D345): the new screen's content comes in from the right going
 * forward and from the left going back, the phone's Back too. Only `<main>` moves, once the page is in
 * place: it never waits for the last one to leave, and the header, the bars and the menu's place stay.
 * Not on the first load. With less motion it only fades.
 *
 * For the shop layout, which every one of these screens shares.
 */
export function useScreenSlide() {
  const nuxtApp = useNuxtApp()
  const justPlaced = useJustPlaced()
  let position = historyPosition()
  let from = 0

  const stops = [
    useRouter().afterEach((to, last, failure) => {
      const before = position
      position = historyPosition()
      if (failure || !last.matched.length || to.path === last.path) return
      const [next, previous] = [screenIndex(to.path), screenIndex(last.path)]
      if (next < 0 || previous < 0 || justPlaced.value) return
      from = position < before || next < previous ? -24 : 24
    }),
    nuxtApp.hook('page:finish', () => {
      const shift = from
      from = 0
      if (!shift) return
      const hidden = { opacity: 0, ...(!lessMotion() && { transform: `translateX(${shift}px)` }) }
      document.querySelector('main')?.animate([hidden, { opacity: 1, transform: 'none' }], { duration: 260, easing: GLIDE })
    }),
  ]
  onScopeDispose(() => stops.forEach(stop => stop()))
}

/** The router numbers its history entries: a smaller one than before is a step back. */
function historyPosition(): number {
  const state: unknown = import.meta.client ? window.history.state : null
  return state && typeof state === 'object' && 'position' in state && typeof state.position === 'number' ? state.position : 0
}
