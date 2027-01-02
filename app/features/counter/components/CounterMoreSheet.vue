<script setup lang="ts">
/** More on a phone (D344): the rail's menu as a sheet from the bottom, one button a line. Choosing closes it first. */
import type { DropdownMenuItem } from '@nuxt/ui'
import type { MoreGroup } from '../utils/links'

defineProps<{ groups: MoreGroup[] }>()
const open = defineModel<boolean>('open', { required: true })

function choose(item: DropdownMenuItem, event: Event) {
  open.value = false
  item.onSelect?.(event)
}
</script>

<template>
  <AppDrawer
    v-model:open="open"
    title="More"
    :ui="{ content: 'max-h-[85dvh]', body: 'divide-y divide-default px-2 py-0' }"
  >
    <template #body>
      <section
        v-for="group in groups"
        :key="group.label"
        class="space-y-1 py-3"
        :aria-label="group.label"
      >
        <h3 class="truncate px-2.5 text-sm font-semibold text-highlighted">
          {{ group.label }}
        </h3>
        <ul>
          <li
            v-for="item in group.items"
            :key="item.label"
          >
            <UButton
              :to="item.to"
              :label="item.label"
              :icon="item.icon"
              :disabled="item.disabled"
              color="neutral"
              variant="ghost"
              block
              class="justify-start py-2.5"
              @click="event => choose(item, event)"
            />
          </li>
        </ul>
      </section>
    </template>
  </AppDrawer>
</template>
