<script setup lang="ts">
/** The customer's order pages while the platform has paused the cafe (D320): no new orders, theirs go on. */
defineProps<{
  /** An order here isn't finished yet. */
  inProgress: boolean
}>()

const { paused } = useCafePause()
const { name } = useCafe()
</script>

<template>
  <UAlert
    v-if="paused"
    role="status"
    color="warning"
    variant="subtle"
    icon="i-lucide-circle-pause"
    :title="`${name || 'This cafe'} is paused right now`"
    :description="inProgress ? 'It takes no new orders, but yours goes on: the counter will finish it.' : 'It takes no new orders until it is back.'"
  />
</template>
