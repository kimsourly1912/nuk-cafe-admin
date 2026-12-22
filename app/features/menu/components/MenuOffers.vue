<script setup lang="ts">
/**
 * The menu's offers (M1, D163): each live promotion as a card with its poster, badge and last day,
 * in a row that scrolls sideways on phones. A card opens the offer (`MenuOfferSheet`). Rendered on
 * the server like the rest of the menu; the sheet or dialog is chosen by width only when opened.
 */
import type { PublicPromotion } from '#shared/contracts/menu-promotions'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import type { MenuSection } from '../utils/menu'

/** Loaded once the page is quiet, not with the menu, so the first tap still finds it ready (D313). */
const loadSheet = () => import('./MenuOfferSheet.vue')
const MenuOfferSheet = defineAsyncComponent(loadSheet)
onNuxtReady(() => void loadSheet().catch(() => {}))

const props = defineProps<{
  promotions: PublicPromotion[]
  /** The menu now: an offer's items are grouped by the category they sit in. */
  sections: MenuSection[]
}>()
const emit = defineEmits<{ 'open-item': [item: PublicMenuItem] }>()

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const until = (endsOn: string | null) => (endsOn ? `Until ${Number(endsOn.slice(8, 10))} ${MONTHS[Number(endsOn.slice(5, 7)) - 1]}` : null)

const open = ref(false)
const selectedId = ref<string>()
const shown = computed(() => props.promotions.find(promotion => promotion.id === selectedId.value))

// Another offer can keep this component mounted after the selected offer ends.
watch(shown, (promotion) => {
  if (promotion) return
  open.value = false
  selectedId.value = undefined
})

/** Opens an offer by id (a channel post's `?promo=`, M2a); whether it is on the menu now. */
function showById(id: string): boolean {
  if (!props.promotions.some(promotion => promotion.id === id)) return false
  selectedId.value = id
  open.value = true
  return true
}
defineExpose({ showById })

function openItem(item: PublicMenuItem) {
  open.value = false
  emit('open-item', item)
}
</script>

<template>
  <section
    aria-labelledby="menu-offers"
    class="space-y-3"
  >
    <h2
      id="menu-offers"
      class="text-xl font-semibold text-highlighted"
    >
      Offers
    </h2>
    <ul class="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 xl:grid-cols-3">
      <li
        v-for="promotion in promotions"
        :key="promotion.id"
        class="w-[85%] shrink-0 snap-start sm:w-auto"
      >
        <article class="relative flex h-full gap-3 rounded-lg border border-default bg-default p-3">
          <div class="aspect-4/5 w-20 shrink-0 overflow-hidden rounded-md bg-elevated">
            <img
              v-if="promotion.posterSmallUrl"
              :src="promotion.posterSmallUrl"
              alt=""
              loading="lazy"
              class="size-full object-cover"
            >
            <div
              v-else
              class="flex size-full items-center justify-center bg-error/10 text-error"
            >
              <UIcon
                name="i-lucide-badge-percent"
                class="size-7"
              />
            </div>
          </div>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <UBadge
              :label="promotion.label"
              color="error"
              variant="solid"
              size="sm"
              class="self-start"
            />
            <h3 class="font-semibold text-highlighted">
              <button
                type="button"
                class="text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-primary"
                @click="showById(promotion.id)"
              >
                {{ promotion.name }}
              </button>
            </h3>
            <p
              v-if="promotion.description"
              class="line-clamp-2 text-sm text-muted"
            >
              {{ promotion.description }}
            </p>
            <p class="mt-auto text-xs text-muted">
              {{ [pluralize(promotion.itemIds.length, ['item', 'items']), until(promotion.endsOn)].filter(Boolean).join(' · ') }}
            </p>
          </div>
        </article>
      </li>
    </ul>

    <!-- Mounted once an offer is opened (browser only): the server has no width, so a shell chosen by
      it on the server would differ from a phone's (a hydration mismatch, D251). -->
    <MenuOfferSheet
      v-if="shown"
      v-model:open="open"
      :promotion="shown"
      :until="until(shown.endsOn)"
      :sections="sections"
      @open-item="openItem"
    />
  </section>
</template>
