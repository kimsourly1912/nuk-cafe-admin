<script setup lang="ts">
/**
 * One A4 page of QR cards (D339, D347), the same on screen and on paper: lengths are millimetres of
 * the page, scaled to its width on screen. Its colors are the paper's, whatever the color mode: a
 * black code on white with its own blank border (`QrCode`), and the look's brown. Real sizes, fixed
 * colors and page breaks are what Tailwind's tokens can't express, so they are this component's own CSS.
 */
import type { CardsPerPage, PrintLook } from '../utils/print-sheets'
import { nameSize, SHEET_LAYOUTS } from '../utils/print-sheets'

export interface PrintCard {
  key: string
  cafeName: string
  /** The table's name; the menu's card has none. */
  tableName?: string
  /** The address in the code. */
  url: string
  /** What the code is, for screen readers. */
  codeLabel: string
  /** What to do with it: "Scan to order", and the same in Khmer. */
  caption: string
  captionKhmer: string
}

const props = defineProps<{ cards: PrintCard[], perPage: CardsPerPage, look: PrintLook, khmer: boolean, logoUrl: string | null }>()

const sheetStyle = computed(() => {
  const { columns, rows, padding, text } = SHEET_LAYOUTS[props.perPage]
  return {
    'gridTemplateColumns': `repeat(${columns}, minmax(0, 1fr))`,
    'gridTemplateRows': `repeat(${rows}, minmax(0, 1fr))`,
    '--padding': padding,
    '--text': text,
  }
})
const sizeOf = (name: string, of: 'table' | 'cafe') => ({ '--size': nameSize(name, { of, look: props.look, perPage: props.perPage }) })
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
        :class="look"
        :aria-label="card.tableName ?? card.cafeName"
      >
        <div class="inner">
          <div class="head">
            <div class="cafe">
              <img
                v-if="logoUrl"
                :src="logoUrl"
                alt=""
                class="logo"
              >
              <p
                class="line cafe-name"
                :style="sizeOf(card.cafeName, 'cafe')"
              >
                {{ card.cafeName }}
              </p>
            </div>
            <h3
              v-if="card.tableName"
              class="line table-name"
              :style="sizeOf(card.tableName, 'table')"
            >
              {{ card.tableName }}
            </h3>
          </div>
          <QrCode
            :value="card.url"
            :label="card.codeLabel"
            class="code"
          />
          <div class="words">
            <p class="line">
              {{ card.caption }}
            </p>
            <p
              v-if="khmer"
              lang="km"
              class="line khmer"
            >
              {{ card.captionKhmer }}
            </p>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
/* A page far off the screen isn't laid out or painted; on paper every page is (below). */
.sheet {
  --brown: #92400e;

  container-type: inline-size;
  content-visibility: auto;
  aspect-ratio: 210 / 297;
  background: #fff;
  color: #000;
  print-color-adjust: exact;
}

/* A4 without the print margins (14 mm and 12 mm, tailwind.css), a millimetre short so rounding never adds a page. */
.cards {
  --mm: calc(100cqw / 210);

  display: grid;
  width: calc(186 * var(--mm));
  height: calc(268 * var(--mm));
  margin: calc(14 * var(--mm)) calc(12 * var(--mm)) 0;
  border-block-start: 1px dashed #bbb;
  border-inline-start: 1px dashed #bbb;
}

.card {
  min-width: 0;
  min-height: 0;
  padding: calc(var(--padding) * var(--mm));
  border-block-end: 1px dashed #bbb;
  border-inline-end: 1px dashed #bbb;
  text-align: center;
  break-inside: avoid;
}

.inner,
.head {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.inner {
  height: 100%;
}

.head {
  max-width: 100%;
}

.cafe {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(2 * var(--mm));
  min-width: 0;
  max-width: 100%;
}

/* A wide logo is up to three times its height, and gives way to a long name; it's never cut. */
.logo {
  flex: 0 1 auto;
  width: auto;
  min-width: calc(1.9 * var(--text) * var(--mm));
  max-width: calc(5.7 * var(--text) * var(--mm));
  height: calc(1.9 * var(--text) * var(--mm));
  object-fit: contain;
}

/* `anywhere` breaks between whole characters, Khmer's too; the line height leaves room for its marks. */
.line {
  min-width: 0;
  max-width: 100%;
  font-size: calc(var(--size, var(--text)) * var(--mm));
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.cafe-name {
  line-height: 1.3;
}

.table-name {
  font-weight: 700;
  line-height: 1.2;
}

/*
 * No font of ours has Khmer letters: the device's own, by the names they have on each system. Named
 * through a variable: @nuxt/fonts downloads and serves every family it finds in a `font-family`.
 */
.khmer {
  --khmer-families:
    'Noto Sans Khmer', 'Khmer OS', 'Khmer OS System', 'Leelawadee UI', 'Khmer UI', 'Khmer Sangam MN', sans-serif;

  font-family: var(--khmer-families);
  line-height: 1.6;
}

/* The code takes the height the words leave. */
.code {
  flex: 1;
  width: 100%;
  min-height: 0;
  margin-block: calc(1 * var(--mm));
}

.color {
  padding-block-start: 0;
}

.color .head {
  flex-direction: row;
  justify-content: space-between;
  align-self: stretch;
  gap: calc(2 * var(--mm));
  max-width: none;
  margin-inline: calc(-1 * var(--padding) * var(--mm));
  padding: calc(0.7 * var(--padding) * var(--mm)) calc(var(--padding) * var(--mm));
  background: var(--brown);
  color: #fff;
}

.color .cafe {
  flex: 1;
  justify-content: flex-start;
  text-align: start;
}

.color .logo {
  padding: calc(0.15 * var(--text) * var(--mm));
  border-radius: calc(0.4 * var(--text) * var(--mm));
  background: #fff;
}

.color .table-name {
  max-width: 55%;
  text-align: end;
}

.frame {
  padding: calc(0.55 * var(--padding) * var(--mm));
}

.frame .inner {
  padding: calc(0.6 * var(--padding) * var(--mm));
  border: calc(1.8 * var(--mm)) solid var(--brown);
  border-radius: calc(5 * var(--mm));
}

/* The name moves under the words; read aloud it stays before the code. */
.frame .head {
  display: contents;
}

.frame .table-name {
  order: 1;
  margin-block-start: calc(1.5 * var(--mm));
  padding: calc(0.8 * var(--mm)) calc(1.2 * var(--padding) * var(--mm));
  border-radius: calc(5 * var(--mm));
  background: var(--brown);
  color: #fff;
}

@media print {
  .sheet {
    content-visibility: visible;
    width: 186mm;
    height: 268mm;
  }

  .sheet:not(:last-child) {
    break-after: page;
  }

  .cards {
    --mm: 1mm;

    margin: 0;
  }
}
</style>
