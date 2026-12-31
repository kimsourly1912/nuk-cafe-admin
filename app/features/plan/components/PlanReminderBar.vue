<script setup lang="ts">
/**
 * The owner's reminder above the admin (D328), like `CafePausedBar`: the last paid days, the extra
 * days, an ended plan, or Free's monthly orders. The layout decides when there is one (`planReminder`).
 */
defineProps<{ text: string }>()

const tenantPath = useTenantPath()
const route = useRoute()
const planPage = computed(() => tenantPath('/admin/plan'))
</script>

<template>
  <div
    role="status"
    class="flex flex-col items-start gap-2 bg-warning px-4 py-2 text-sm font-medium text-inverted sm:flex-row sm:items-center sm:justify-center sm:gap-3 print:hidden"
    data-testid="plan-reminder"
  >
    <span class="flex items-start gap-2">
      <UIcon
        name="i-lucide-calendar-clock"
        class="mt-0.5 size-4 shrink-0"
      />
      <span>{{ text }}</span>
    </span>
    <span class="flex flex-wrap gap-2 empty:hidden">
      <UButton
        v-if="route.path !== planPage"
        label="See your plan"
        :to="planPage"
        size="xs"
        color="neutral"
        variant="solid"
      />
      <PlanContactButton
        size="xs"
        color="neutral"
        variant="solid"
      />
    </span>
  </div>
</template>
