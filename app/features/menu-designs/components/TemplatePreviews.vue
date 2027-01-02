<script setup lang="ts">
/**
 * The templates as small pages with the cafe's own menu (D346): in the editor's panel and where a
 * design is made. One is filled at a time, so a long menu never holds up the screen.
 */
import { useElementSize } from '@vueuse/core'
import type { DesignTemplate, MenuDesignContent } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import { pageHeight, TEMPLATES } from '../utils/design'
import type { PaperIndex } from '../utils/menu-view'
import ScaledPage from './ScaledPage.vue'

const props = defineProps<{
  templates: readonly DesignTemplate[]
  chosen?: DesignTemplate
  fill: (template: DesignTemplate) => MenuDesignContent | null
  /** Filled again when it changes: the size, the colors, the menu. */
  refill: string
  index: PaperIndex
  qr: QrImage | null
}>()
const emit = defineEmits<{ choose: [template: DesignTemplate] }>()

const pages = shallowRef<Partial<Record<DesignTemplate, MenuDesignContent>>>({})
let round = 0
async function fillAll() {
  const mine = ++round
  for (const template of props.templates) {
    await new Promise(resolve => setTimeout(resolve))
    if (mine !== round) return
    const page = props.fill(template)
    if (page) pages.value = { ...pages.value, [template]: page }
  }
}
watch([() => props.refill, () => props.index], fillAll, { immediate: true })
onBeforeUnmount(() => round++)

const first = useTemplateRef<HTMLElement[]>('first')
const { width } = useElementSize(() => first.value?.[0])
/** As wide as the button allows, and never taller than an A4 page that wide. */
const widthOf = (page: MenuDesignContent) => Math.min(width.value, width.value * 142 / pageHeight(page.size))
</script>

<template>
  <ul class="grid grid-cols-3 gap-3 lg:grid-cols-2">
    <li
      v-for="template in templates"
      :key="template"
      class="relative flex flex-col items-center gap-2 rounded-lg border p-2 transition-colors"
      :class="template === chosen ? 'border-primary bg-primary/10' : 'border-default hover:bg-elevated'"
    >
      <span
        ref="first"
        class="grid w-full flex-1 place-items-center"
        aria-hidden="true"
      >
        <ScaledPage
          v-if="pages[template] && width"
          :design="pages[template]"
          :index="index"
          :qr="qr"
          :width="widthOf(pages[template])"
          class="shadow-sm ring ring-default"
        />
        <USkeleton
          v-else
          class="aspect-[210/297] w-full"
        />
      </span>
      <!-- The whole card is the button's: the page inside it isn't part of its name. -->
      <button
        type="button"
        class="text-sm font-medium text-highlighted after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary"
        :aria-pressed="template === chosen"
        :data-testid="`template-${template}`"
        @click="emit('choose', template)"
      >
        {{ TEMPLATES[template].label }}
      </button>
    </li>
  </ul>
</template>
