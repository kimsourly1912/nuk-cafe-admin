/** Where the customer was in each cafe's menu, in pixels from the top; kept for this page load only. */
const usePlaces = () => useState<Record<string, number>>('menu:place', () => ({}))

/**
 * Menu, Orders, Menu on a phone keeps the place in the menu (D339): the bottom bar's links are plain
 * links, which start a page at its top. Left alone from `sm`, where nothing changed.
 */
export function useMenuPlace() {
  const places = usePlaces()
  const slug = useTenantSlug()
  const nuxtApp = useNuxtApp()

  onBeforeRouteLeave(() => {
    const phone = window.matchMedia('(width < 40rem)').matches
    places.value = { ...places.value, [slug.value]: phone ? window.scrollY : 0 }
  })

  onMounted(() => {
    const top = places.value[slug.value]
    if (!top) return
    // Once the page is the one on screen: before that the height is still the last page's.
    const stop = nuxtApp.hook('page:loading:end', () => {
      stop()
      requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' }))
    })
    onScopeDispose(stop)
  })
}

/** The menu page's `scrollToTop`, read by the router before the page is there (so not in the feature): the router leaves the scroll alone when `useMenuPlace` puts it back. */
export const startsAtTop = (slug: unknown) => !usePlaces().value[String(slug)]
