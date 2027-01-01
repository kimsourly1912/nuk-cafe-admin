<script setup lang="ts">
/**
 * One A4 page of QR cards (D339), the same on screen and on paper: lengths are millimetres of the
 * page, scaled to its width on screen. Always black on white, whatever the color mode: it's a
 * picture of the paper. Real sizes and page breaks are what Tailwind's tokens can't express, so they
 * are this component's own CSS.
 */
import type { CardsPerPage } from '../utils/print-sheets'
import { SHEET_LAYOUTS, shrinkFor } from '../utils/print-sheets'

export interface PrintCard {
  key: string
  /** Big: the table's name, or the cafe's on the menu's card. */
  title: string
  /** Above it, when the title is a table's. */
  cafeName?: string
  area?: string | null
  /** The address in the code. */
  url: string
  /** What the code is, for screen readers. */
  codeLabel: string
  /** What to do with it: "Scan to order". */
  caption: string
}

const props = defineProps<{ cards: PrintCard[], perPage: CardsPerPage, logoUrl: string | null }>()

const layout = computed(() => SHEET_LAYOUTS[props.perPage])
const sheetStyle = computed(() => ({
  'gridTemplateColumns': `repeat(${layout.value.columns}, minmax(0, 1fr))`,
  'gridTemplateRows': `repeat(${layout.value.rows}, minmax(0, 1fr))`,
  '--padding': layout.value.padding,
  '--logo': layout.value.logo,
  '--text': layout.value.text,
}))
const titleSize = (text: string) => layout.value.title * shrinkFor(text, 13, 0.45)
const nameSize = (text: string) => layout.value.text * shrinkFor(text, 30, 0.75)
</script>

<template>
  <section class="sheet">
    <div
      class="cards"
      :style="sheetStyle"
    >
      <article
        v-for="card in cards"
        :key="card.key"
        class="card"
        :aria-label="card.title"
      >
        <div
          v-if="logoUrl || card.cafeName"
          class="cafe"
        >
          <img
            v-if="logoUrl"
            :src="logoUrl"
            alt=""
            class="logo"
          >
          <p
            v-if="card.cafeName"
            class="line"
            :style="{ '--size': nameSize(card.cafeName) }"
          >
            {{ card.cafeName }}
          </p>
        </div>
        <h3
          class="line title"
          :style="{ '--size': titleSize(card.title) }"
        >
          {{ card.title }}
        </h3>
        <p
          v-if="card.area"
          class="line"
        >
          {{ card.area }}
        </p>
        <QrCode
          :value="card.url"
          :label="card.codeLabel"
          class="code"
        />
        <p class="line">
          {{ card.caption }}
        </p>
      </article>
    </div>
  </section>
</template>

<style scoped>
/* A4 without the print margins (14 mm and 12 mm, tailwind.css), a millimetre short so rounding never adds a page. */
.sheet {
  container-type: inline-size;
  width: 100%;
  max-width: 186mm;
  aspect-ratio: 186 / 268;
  margin-inline: auto;
  background: #fff;
  color: #000;
}

.cards {
  --mm: calc(100cqw / 186);

  display: grid;
  height: 100%;
  border-block-start: 1px dashed #bbb;
  border-inline-start: 1px dashed #bbb;
}

.card {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  min-height: 0;
  padding: calc(var(--padding) * var(--mm));
  border-block-end: 1px dashed #bbb;
  border-inline-end: 1px dashed #bbb;
  text-align: center;
  break-inside: avoid;
}

.cafe {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(1.5 * var(--mm));
  max-width: 100%;
}

.logo {
  flex-shrink: 0;
  width: calc(var(--logo) * var(--mm));
  height: calc(var(--logo) * var(--mm));
  object-fit: contain;
}

/* `anywhere` breaks between whole characters, Khmer's too; the line height leaves room for its marks. */
.line {
  min-width: 0;
  max-width: 100%;
  font-size: calc(var(--size, var(--text)) * var(--mm));
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.title {
  font-weight: 700;
}

/* The code takes the height the words leave. */
.code {
  flex: 1;
  width: 100%;
  min-height: 0;
}

@media print {
  .sheet {
    width: 186mm;
    height: 268mm;
    margin: 0;
  }

  .sheet:not(:last-child) {
    break-after: page;
  }
}
</style>
