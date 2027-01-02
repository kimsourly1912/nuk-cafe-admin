<script setup lang="ts">
/** More on a phone (D342): the header's menu as a sheet, one button a line. Choosing closes it first. */
import type { DropdownMenuItem } from '@nuxt/ui'

const props = defineProps<{ items: DropdownMenuItem[][] }>()
const open = defineModel<boolean>('open', { required: true })

/** The account's own line is the sheet's description. */
const account = computed(() => props.items.flat().find(item => item.type === 'label'))
const groups = computed(() => props.items.map(group => group.filter(item => item.type !== 'label')).filter(group => group.length > 0))

function choose(item: DropdownMenuItem, event: Event) {
  open.value = false
  item.onSelect?.(event)
}
</script>

<template>
  <AppDrawer
    v-model:open="open"
    title="More"
    :description="[account?.label, account?.description].filter(Boolean).join(' · ')"
    handle
    :ui="{ content: 'max-h-[85dvh]', body: 'divide-y divide-default px-2 py-0' }"
  >
    <template #body>
      <ul
        v-for="(group, index) in groups"
        :key="index"
        class="py-2"
      >
        <li
          v-for="item in group"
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
            class="justify-start gap-3 px-3 text-base"
            @click="event => choose(item, event)"
          />
        </li>
      </ul>
    </template>
  </AppDrawer>
</template>
