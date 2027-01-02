/** Where the customer was in each cafe's menu, in pixels from the top; kept for this page load only. */
const usePlaces = () => useState<Record<string, number>>('menu:place', () => ({}))

/**
 * Orders, or Your order, and back keeps the place in the menu, at every width (D341, D343): "Add more
 * items" and the bottom bar are plain links, which start a page at its top.
 */
export function useMenuPlace() {
  const places = usePlaces()
  const slug = useTenantSlug()
  const nuxtApp = useNuxtApp()

  onBeforeRouteLeave(() => {
    places.value = { ...places.value, [slug.value]: window.scrollY }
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
