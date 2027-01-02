<script setup lang="ts" generic="T extends string">
/** The counter's underlined tabs (D344): a row that doesn't fit scrolls, the chosen tab kept in view (D128). */
import type { TabsItem } from '@nuxt/ui'

defineProps<{ items: (TabsItem & { value: T })[], label: string }>()
const tab = defineModel<T>({ required: true })

const row = useTemplateRef('row')
useCenteredTab(row, () => tab.value)
</script>

<template>
  <!-- UTabs puts attributes on its wrapper, not the tablist: the group carries the name. -->
  <div
    ref="row"
    role="group"
    :aria-label="label"
  >
    <UTabs
      v-model="tab"
      :items="items"
      :content="false"
      variant="link"
      class="w-full"
    />
  </div>
</template>
