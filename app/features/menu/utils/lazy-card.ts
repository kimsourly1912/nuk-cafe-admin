import { defineAsyncComponent, hydrateOnInteraction, hydrateOnVisible } from 'vue'
import MenuItemCard from '../components/MenuItemCard.vue'

/**
 * `MenuItemCard`, brought to life when it comes near the screen (D313): the server's page already
 * shows every card, and hydrating them all at once kept a phone from answering the first tap.
 * A tap that arrives before that (a quick scroll) hydrates the card and is then delivered to it, so
 * none is lost. A card whose item, quantity or `closed` changes first is rendered anew by Vue.
 *
 * Only for the server's page; in the browser (a search, another branch) it renders like any other.
 */
export const LazyMenuItemCard = defineAsyncComponent({
  loader: () => Promise.resolve(MenuItemCard),
  hydrate: (hydrate, forEachElement) => {
    let done = false
    const stops: (() => void)[] = []
    const stop = () => stops.forEach(end => end())
    const once = () => {
      if (done) return
      done = true
      // Before hydrating: the other trigger must not run it again, or deliver a later tap twice.
      stop()
      hydrate()
    }
    for (const strategy of [hydrateOnVisible({ rootMargin: '400px' }), hydrateOnInteraction('click')]) {
      if (done) break
      const end = strategy(once, forEachElement)
      if (end) stops.push(end)
    }
    return stop
  },
})
