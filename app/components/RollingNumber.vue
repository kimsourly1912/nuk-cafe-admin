<script setup lang="ts">
/**
 * A number on one strip of digits (D345): when it changes the strip glides to the new one in 280 ms, and
 * from where it is when it changes again before that, so quick taps never jump or queue. At rest only
 * the number itself is in the page. Instantly with less motion.
 *
 * Its row is one line of the text around it (`1lh`): set the size with text classes.
 *
 * @example
 * <RollingNumber :value="quantity" class="text-base/6" />
 */
const props = defineProps<{ value: number }>()

/** Rows kept in the page while it glides. A bigger jump starts nearer. */
const MAX_ROWS = 20

const strip = useTemplateRef<HTMLElement>('strip')
const rows = shallowRef([props.value])
let glideNow: Animation | undefined

/** Which number the eye is at now, between two rows while it glides. */
function position() {
  const el = strip.value
  const first = rows.value[0]!
  if (!el || !glideNow) return rows.value.length === 1 ? first : props.value
  const height = el.offsetHeight / rows.value.length
  return first - new DOMMatrix(getComputedStyle(el).transform).m42 / height
}

watch(() => props.value, async (next) => {
  const at = position()
  const from = Math.min(Math.max(at, next - MAX_ROWS), next + MAX_ROWS)
  const low = Math.floor(Math.min(from, next))
  const high = Math.ceil(Math.max(from, next))
  rows.value = lessMotion() ? [next] : Array.from({ length: high - low + 1 }, (_, index) => low + index)
  await nextTick()
  glideNow?.cancel()
  glideNow = undefined
  const el = strip.value
  if (!el || rows.value.length === 1) return
  const height = el.offsetHeight / rows.value.length
  const animation = el.animate([
    { transform: `translateY(${-(from - low) * height}px)` },
    { transform: `translateY(${-(next - low) * height}px)` },
  ], { duration: 280, easing: GLIDE, fill: 'forwards' })
  glideNow = animation
  animation.onfinish = async () => {
    if (glideNow !== animation) return
    rows.value = [next]
    await nextTick()
    if (glideNow !== animation) return
    animation.cancel()
    glideNow = undefined
  }
})
onBeforeUnmount(() => glideNow?.cancel())
</script>

<template>
  <span class="inline-block h-lh overflow-hidden align-top tabular-nums mask-y-from-78% mask-y-to-100%">
    <span class="sr-only">{{ value }}</span>
    <span
      ref="strip"
      aria-hidden="true"
      class="block"
      data-testid="rolling-strip"
    >
      <span
        v-for="row in rows"
        :key="row"
        class="block h-lh"
      >{{ row }}</span>
    </span>
  </span>
</template>
