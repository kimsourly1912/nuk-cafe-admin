<script setup lang="ts" generic="T extends string | number">
/** One of a few, side by side (D346): the chosen one is pressed. */
defineProps<{ label: string, items: { value: T, label?: string, icon?: string, name?: string }[], showLabel?: boolean }>()
const choice = defineModel<T>({ required: true })
</script>

<template>
  <div
    role="group"
    :aria-label="label"
  >
    <p
      v-if="showLabel"
      class="mb-2 text-sm font-medium text-default"
      aria-hidden="true"
    >
      {{ label }}
    </p>
    <UFieldGroup class="flex w-full">
      <UButton
        v-for="item in items"
        :key="item.value"
        :label="item.label"
        :icon="item.icon"
        color="neutral"
        :variant="item.value === choice ? 'solid' : 'outline'"
        class="flex-1 justify-center"
        :aria-pressed="item.value === choice"
        :aria-label="item.name"
        @click="choice = item.value"
      />
    </UFieldGroup>
  </div>
</template>
