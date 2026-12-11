<script setup lang="ts">
/**
 * Inline error for failed loads (e.g. a list's `useAsyncData` error).
 *
 * @example
 * <ApiErrorAlert v-if="error" :error="error" title="Could not load categories" @retry="refresh()" />
 */
const props = defineProps<{
  error: unknown
  title?: string
  retryLabel?: string
}>()

const emit = defineEmits<{ retry: [] }>()

const apiError = computed(() => ApiError.from(props.error))
</script>

<template>
  <UAlert
    color="error"
    variant="subtle"
    icon="i-lucide-circle-alert"
    :title="title ?? 'Could not load data'"
    :actions="[{ label: retryLabel ?? 'Retry', icon: 'i-lucide-refresh-cw', onClick: () => emit('retry') }]"
  >
    <template #description>
      <p>{{ apiError.message }}</p>
      <p
        v-if="apiError.status >= 500 && apiError.requestId"
        class="mt-1 text-xs select-text"
      >
        Request ID <span class="break-all">{{ apiError.requestId }}</span>
      </p>
    </template>
  </UAlert>
</template>
