<script setup lang="ts">
/** How the cards look on paper (D347): how many to a page, the look, and the Khmer line. */
import type { CardsPerPage, PrintLook } from '../utils/print-sheets'
import { CARDS_PER_PAGE, SHEET_LAYOUTS } from '../utils/print-sheets'

defineProps<{
  /** "Cards on a page", or "Copies on a page" for the menu's card. */
  perPageLabel: string
}>()
const perPage = defineModel<CardsPerPage>('perPage', { required: true })
const look = defineModel<PrintLook>('look', { required: true })
const khmer = defineModel<boolean>('khmer', { required: true })

const PER_PAGE_ITEMS = CARDS_PER_PAGE.map(value => ({ value, label: String(value) }))
const LOOK_ITEMS: { value: PrintLook, label: string }[] = [
  { value: 'color', label: 'Color' },
  { value: 'simple', label: 'Simple' },
  { value: 'frame', label: 'Frame' },
]
/** The radios themselves are hidden: on a phone `app.config.ts` gives a radio room of its own, which moved the picture. */
const CARD_UI = { legend: 'mb-2 font-semibold text-highlighted', item: 'relative justify-center px-1 py-2', base: 'max-sm:absolute max-sm:after:hidden' }
const gridOf = (count: CardsPerPage) => ({
  gridTemplate: `repeat(${SHEET_LAYOUTS[count].rows}, 1fr) / repeat(${SHEET_LAYOUTS[count].columns}, 1fr)`,
})
</script>

<template>
  <URadioGroup
    v-model="perPage"
    :items="PER_PAGE_ITEMS"
    :legend="perPageLabel"
    variant="card"
    orientation="horizontal"
    indicator="hidden"
    :ui="{ ...CARD_UI, fieldset: 'grid grid-cols-4 gap-2' }"
  >
    <template #label="{ item }">
      <span class="flex flex-col items-center gap-1.5 tabular-nums">
        <span
          aria-hidden="true"
          class="mini"
          :style="gridOf(item.value)"
        >
          <i
            v-for="n in item.value"
            :key="n"
          />
        </span>
        {{ item.label }}
      </span>
    </template>
  </URadioGroup>

  <URadioGroup
    v-model="look"
    :items="LOOK_ITEMS"
    legend="Look"
    variant="card"
    orientation="horizontal"
    indicator="hidden"
    :ui="{ ...CARD_UI, fieldset: 'grid grid-cols-3 gap-2' }"
  >
    <template #label="{ item }">
      <span class="flex flex-col items-center gap-1.5">
        <span
          aria-hidden="true"
          class="picture"
          :class="item.value"
        >
          <i class="name" />
          <i class="code" />
        </span>
        {{ item.label }}
      </span>
    </template>
  </URadioGroup>

  <USwitch
    v-model="khmer"
    label="Khmer words"
    description="Under the English line"
  />
</template>

<style scoped>
/* Small pictures of the paper: its colors, the same in both color modes (PrintSheet). */
.mini,
.picture {
  display: grid;
  background: #fff;
  border: 1px solid #b9b0aa;
}

.mini {
  gap: 2px;
  width: 34px;
  height: 48px;
  padding: 3px;
  border-radius: 3px;
}

.mini i {
  background: #8a7f78;
  border-radius: 1px;
}

.picture {
  gap: 4px;
  place-content: center;
  justify-items: center;
  width: 54px;
  height: 64px;
  overflow: hidden;
  border-radius: 5px;
}

.picture .name {
  width: 26px;
  height: 6px;
  background: #000;
  border-radius: 2px;
}

.picture .code {
  width: 24px;
  height: 24px;
  background: repeating-conic-gradient(#000 0 25%, #fff 0 50%) 0 / 8px 8px;
}

.picture.color {
  align-content: start;
  gap: 7px;
}

.picture.color .name {
  width: 54px;
  height: 20px;
  background: #92400e;
  border-radius: 0;
}

.picture.frame {
  border: 3px solid #92400e;
  border-radius: 9px;
}

.picture.frame .name {
  order: 1;
  background: #92400e;
  border-radius: 9px;
}
</style>
