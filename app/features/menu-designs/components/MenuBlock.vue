<script setup lang="ts">
/** A menu block on the page (D345): a category's name and its items, as a list or as pictures. Reads the menu; the design holds ids only. */
import type { DesignPalette, MenuThing } from '#shared/contracts/menu-designs'
import { cssColor, fontFamily, FONTS, hasKhmer, wordsOn } from '../utils/design'
import type { PaperIndex } from '../utils/menu-view'
import { menuView } from '../utils/menu-view'

const props = defineProps<{ block: MenuThing, palette: DesignPalette, index: PaperIndex }>()

const view = computed(() => menuView(props.block, props.index))
const titleStyle = computed(() => ({
  fontFamily: fontFamily(props.block.titleFont),
  fontWeight: props.block.titleFont === 'serif' || props.block.titleFont === 'hand' ? 400 : 700,
  color: cssColor(props.block.titleColor, props.palette),
}))
const priceColor = computed(() => cssColor(props.block.priceColor, props.palette))
const column = computed(() => ({ width: `${view.value.priceWidth}em` }))
const bestStyle = computed(() => {
  const background = cssColor(props.block.titleColor, props.palette)
  return { background, color: wordsOn(background) }
})
const nameWeight = computed(() => (FONTS[props.block.itemFont].alwaysBold ? 700 : undefined))
</script>

<template>
  <div
    v-if="view.rows.length && ((block.showTitle && view.title) || view.headings.length)"
    class="block-head"
  >
    <div
      class="block-title"
      :class="{ khmer: hasKhmer(view.title) }"
      :style="titleStyle"
    >
      {{ block.showTitle ? view.title : '' }}
    </div>
    <div
      v-if="view.headings.length"
      class="prices headings"
    >
      <span
        v-for="heading in view.headings"
        :key="heading"
        :style="column"
      >{{ heading }}</span>
    </div>
  </div>

  <ul
    v-if="block.layout === 'list'"
    :class="{ 'list-two': block.columns > 1 }"
  >
    <li
      v-for="row in view.rows"
      :key="row.id"
      class="row"
      :data-item="row.id"
    >
      <img
        v-if="row.photo"
        :src="row.photo"
        :alt="row.name"
        draggable="false"
      >
      <span
        class="row-name"
        :class="{ khmer: hasKhmer(row.name) }"
        :style="{ fontWeight: nameWeight }"
      >{{ row.name }}<span
        v-if="row.best"
        class="best"
        :style="bestStyle"
      >Best seller</span></span>
      <span
        class="row-space"
        :class="{ 'row-dots': block.showDots }"
      />
      <span
        class="prices"
        :class="{ 'prices-own': !view.headings.length && row.prices.length > 1 }"
        :style="{ color: priceColor }"
      >
        <span
          v-for="(price, i) in row.prices"
          :key="i"
          :style="view.headings.length ? column : undefined"
        >{{ price }}</span>
      </span>
    </li>
  </ul>

  <div
    v-else
    class="cards"
    :style="{ gridTemplateColumns: `repeat(${block.columns}, 1fr)` }"
  >
    <div
      v-for="row in view.rows"
      :key="row.id"
      class="card"
      :data-item="row.id"
    >
      <img
        v-if="row.photo"
        :src="row.photo"
        :alt="row.name"
        draggable="false"
      >
      <span
        v-if="row.best"
        class="best"
        :style="bestStyle"
      >Best seller</span>
      <div
        class="card-name"
        :class="{ khmer: hasKhmer(row.name) }"
      >
        {{ row.name }}
      </div>
      <div
        class="prices"
        :style="{ color: priceColor }"
      >
        <span
          v-for="(price, i) in row.prices"
          :key="i"
        >{{ price }}</span>
      </div>
    </div>
  </div>
</template>
