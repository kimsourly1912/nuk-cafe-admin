<script setup lang="ts">
/**
 * A menu item's photo wherever it's shown (D158), chosen by where it's used, not by the screen:
 * `card` (the square: menu cards, checkout, orders) or `detail` (4:3: the item's page, the admin
 * grid; a 600 px file on phones, 1200 px on larger screens). While it loads, its tiny blurred
 * placeholder fills the box, then the photo replaces it; below the fold it loads only when scrolled
 * near (`eager` for the one photo that must show at once). No photo, or one that fails: `icon`.
 *
 * The parent gives the box its size and shape (`class="size-24 rounded-md"`, `aspect-4/3 w-full`);
 * the photo covers it.
 *
 * @example
 * <MenuItemImage :image="item.image" usage="detail" eager class="aspect-4/3 w-full rounded-lg" />
 * <MenuItemImage :src="line.imageUrl" usage="card" class="size-14 rounded-md" />
 */
import type { MenuImage } from '#shared/contracts/media'

const props = withDefaults(defineProps<{
  image?: MenuImage | null
  /** Only a URL (a checkout line, a photo the form just uploaded): used as every size. */
  src?: string | null
  usage: 'card' | 'detail'
  /** The `detail` photo's width on screen, for the browser's choice of file. */
  sizes?: string
  eager?: boolean
  /**
   * Below a phone's first screen, on a server-rendered page: from `sm` it loads as always; on a phone
   * it's asked for when it's near the screen (D314), so it doesn't slow the first screen's.
   * The page puts `PHOTO_WAITER_SCRIPT` in its HTML.
   */
  later?: boolean
  alt?: string
  icon?: string
  /** Greyed out (a sold-out or archived item). */
  muted?: boolean
}>(), { sizes: '(min-width: 640px) 32rem, 100vw', alt: '', icon: 'i-lucide-coffee' })

const url = computed(() => (props.image ? (props.usage === 'card' ? props.image.card : props.image.detail) : props.src) ?? null)
const srcset = computed(() => (props.usage === 'detail' && props.image?.detailSmall ? `${props.image.detailSmall} 600w, ${props.image.detail} 1200w` : undefined))
const placeholder = computed(() => props.image?.placeholder ?? null)

const img = useTemplateRef<HTMLImageElement>('img')
// The server's page shows the photo as soon as it arrives; once the app runs, a photo still
// loading replaces its placeholder when it's all there, without a fade (D314). Both start the same, so hydration matches.
const mounted = ref(false)
const loaded = ref(false)
const failed = ref(false)
// Decided once: a menu refresh that moves the item mustn't take back a photo already asked for.
const waits = ref(props.later)
onMounted(() => {
  if (waits.value && img.value) askWhenNear(img.value)
  onLoad()
  mounted.value = true
})
/** The photo itself is there: not the blank picture it shows while it waits (`later`). */
function onLoad() {
  const { complete, naturalWidth, currentSrc } = img.value ?? {}
  loaded.value = Boolean(complete && naturalWidth && currentSrc !== BLANK_IMAGE)
}
watch(url, () => {
  waits.value = false
  loaded.value = false
  failed.value = false
})
</script>

<template>
  <div
    class="relative flex shrink-0 items-center justify-center overflow-hidden bg-elevated"
    :class="[muted && 'opacity-50 grayscale', (!url || failed) && 'in-data-customer:bg-primary/10']"
  >
    <img
      v-if="placeholder && url && !failed && !loaded"
      :src="placeholder"
      alt=""
      aria-hidden="true"
      class="absolute inset-0 size-full scale-110 object-cover blur-md"
    >
    <picture
      v-if="url && !failed"
      class="contents"
    >
      <!-- The page's script may have set `media` to "all" before Vue gets here: meant, so no mismatch. -->
      <source
        v-if="waits"
        data-later
        data-allow-mismatch="attribute"
        media="(min-width: 40rem)"
        :srcset="url"
      >
      <img
        ref="img"
        :src="waits ? BLANK_IMAGE : url"
        :srcset="srcset"
        :sizes="srcset ? sizes : undefined"
        :alt="alt"
        :loading="eager ? 'eager' : 'lazy'"
        :fetchpriority="eager ? 'high' : undefined"
        decoding="async"
        class="relative size-full object-cover"
        :class="mounted && !loaded && 'opacity-0'"
        @load="onLoad"
        @error="failed = true"
      >
    </picture>
    <UIcon
      v-else
      :name="icon"
      class="size-2/5 max-h-10 max-w-10 text-dimmed in-data-customer:text-primary"
    />
  </div>
</template>
