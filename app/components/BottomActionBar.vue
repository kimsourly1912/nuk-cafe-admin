<script setup lang="ts">
/**
 * The one bottom action bar (D77 decision 3, D78): a page's mode bar, Save bar or bulk bar. Features
 * supply ordinary Nuxt UI buttons; the bar owns only where it sits and how it stays out of the way:
 *
 * - **Below `lg`** it's fixed to the bottom of the screen, full width, above the home indicator
 *   (safe-area padding). While it shows, its scroll container gets matching bottom padding (the last
 *   content is never under it) and `scroll-padding-bottom` (a focused field is never scrolled under it).
 *   While a text field elsewhere has focus (an on-screen keyboard), it steps aside.
 * - **From `lg`**, `expanded` decides: `inline` sits where the bar is placed (above the content),
 *   `pinned` sticks to the bottom of the panel (place it last in the body), `hidden` isn't shown (the
 *   page has the action elsewhere, e.g. in the navbar).
 * - **Only one bar shows at a time**: the most recently opened one.
 * - **`nav`** (D341): the page's own navigation instead of actions, a `<nav>` on phones only, always at
 *   the very bottom. An action bar sits above it. Both step aside for the keyboard. Its height is
 *   fixed, so CSS makes the room for it (`data-bottom-nav` in tailwind.css) and nothing is measured:
 *   the menu's first load stays fast. `nav="md"`: until 768px, the counter's (D344).
 *
 * - **`floating`** (D345): one wide button over the page instead of a bar, above the navigation: the
 *   menu's order. It brings its own surface. The same one-at-a-time, room and keyboard rules.
 *
 * `max-lg:m-0`: a parent's `space-y-*` margin would otherwise lift the fixed bar off the bottom edge.
 * It adds no colors, radius, shadows or button styles of its own beyond Nuxt UI's surface tokens.
 *
 * @example
 * <BottomActionBar label="Reorder" :open="mode === 'reorder'">
 *   <p class="min-w-0 flex-1 text-sm text-muted">Drag a row or use its arrows.</p>
 *   <UButton label="Save order" @click="save" />
 * </BottomActionBar>
 */
import { useElementSize } from '@vueuse/core'

const props = withDefaults(defineProps<{
  /** The toolbar's accessible name ("Bulk actions", "Reorder"). */
  label: string
  open?: boolean
  expanded?: 'inline' | 'pinned' | 'hidden'
  nav?: boolean | 'md'
  floating?: boolean
}>(), { open: true, expanded: 'inline', nav: false })

const id = useId()
const { isCompact, isTablet, isExpanded } = useLayoutContext()

// One bar at a time, app-wide: the last one that wants to show wins. The navigation isn't one of them.
const stack = useState<string[]>('bottom-action-bar:stack', () => [])
const wants = computed(() => props.open && !props.nav && !(isExpanded.value && props.expanded === 'hidden'))
function leave() {
  stack.value = stack.value.filter(entry => entry !== id)
}
watch(wants, (want) => {
  leave()
  if (want) stack.value = [...stack.value, id]
}, { immediate: true })
onBeforeUnmount(leave)
const active = computed(() => (props.nav ? props.open : stack.value.at(-1) === id))

const bar = useTemplateRef<HTMLElement>('bar')
const fixed = computed(() => props.nav || !isExpanded.value)

// An on-screen keyboard: a text field outside the bar has focus.
const typing = ref(false)
function onFocusChange() {
  const focused = document.activeElement
  typing.value = isTextEntry(focused) && !bar.value?.contains(focused)
}
// `focusout` runs before focus lands elsewhere: check once it has, so moving from one field to the
// next doesn't flash the bar.
function onFocusOut() {
  requestAnimationFrame(onFocusChange)
}
onMounted(() => {
  onFocusChange()
  document.addEventListener('focusin', onFocusChange)
  document.addEventListener('focusout', onFocusOut)
})
onBeforeUnmount(() => {
  document.removeEventListener('focusin', onFocusChange)
  document.removeEventListener('focusout', onFocusOut)
})

const shown = computed(() => active.value && !(fixed.value && typing.value))

// While it's fixed, its scroll container makes room for it. The room stays while the bar steps aside
// for the keyboard (height 0), so the content doesn't jump under the user's finger.
const { height } = useElementSize(() => (props.nav ? null : bar.value), undefined, { box: 'border-box' })
/** The container the bar makes room in, while it does. */
let container: HTMLElement | undefined

function scrollContainerOf(element: HTMLElement) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : undefined
}
function releaseRoom() {
  if (container) setBottomRoom(container, id, null)
  container = undefined
}
function makeRoom(barHeight: number) {
  if (!bar.value) return
  container ??= scrollContainerOf(bar.value)
  if (container) setBottomRoom(container, id, barHeight)
}
watch([active, fixed, height], ([isActive, isFixed, barHeight]) => {
  if (props.nav) return
  if (!isActive || !isFixed) releaseRoom()
  else if (barHeight > 0) makeRoom(barHeight)
}, { flush: 'post' })
// Another width class: another padding, and on the counter another container (D347).
watch([isCompact, isTablet], () => {
  if (!container) return
  releaseRoom()
  makeRoom(height.value)
}, { flush: 'post' })
onBeforeUnmount(releaseRoom)

// What an action bar covers now: messages stay above it (`--bottom-bars` in tailwind.css, D341).
watch([active, fixed, height], ([isActive, isFixed, barHeight]) => {
  if (isActive) setHeight(isFixed ? barHeight : 0)
  // Another action bar took over: it says its own.
  else if (!stack.value.length) setHeight(0)
})
// Only when it changes: a new value on `<html>` restyles the whole page.
function setHeight(value: number) {
  const { style } = document.documentElement
  if (props.nav || (Number.parseFloat(style.getPropertyValue('--action-bar')) || 0) === value) return
  if (value) style.setProperty('--action-bar', `${value}px`)
  else style.removeProperty('--action-bar')
}
onBeforeUnmount(() => {
  if (!stack.value.length) setHeight(0)
})
</script>

<template>
  <component
    :is="nav ? 'nav' : 'div'"
    v-if="active"
    v-show="shown"
    ref="bar"
    :role="nav ? undefined : 'toolbar'"
    :aria-label="label"
    class="fixed inset-x-0 z-30"
    :class="floating ? 'bottom-(--bottom-nav,0px) px-3 pt-3 pb-(--bottom-bar-end,max(env(safe-area-inset-bottom),0.75rem)) pointer-events-none *:pointer-events-auto lg:hidden' : nav
      ? ['border-t border-default bg-default bottom-0 flex pb-[env(safe-area-inset-bottom)]', nav === 'md' ? 'md:hidden' : 'sm:hidden']
      : ['border-t border-default bg-default in-data-customer:max-lg:rounded-t-2xl in-data-customer:max-lg:shadow-lg max-lg:m-0 bottom-(--bottom-nav,0px) flex flex-wrap items-center gap-2 px-4 pt-3 pb-(--bottom-bar-end,max(env(safe-area-inset-bottom),0.75rem))', {
        'lg:static lg:z-auto lg:rounded-lg lg:border lg:bg-elevated/40 lg:px-3 lg:py-2': expanded === 'inline',
        'lg:sticky lg:bottom-4 lg:mx-auto lg:w-fit lg:rounded-lg lg:border lg:px-3 lg:py-2': expanded === 'pinned',
        'lg:hidden': expanded === 'hidden',
      }]"
  >
    <slot />
  </component>
</template>
