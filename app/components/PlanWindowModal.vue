<script setup lang="ts">
/**
 * The plan window (D328): one line on why it opened, then the plans with the cafe's own marked. Only
 * the cafe's owner, in the admin, sees plans and prices; anyone else, and everyone at the counter,
 * gets the reason and "Ask the cafe's owner". It explains and never decides. Opened by
 * `usePlanWindow()` only.
 */
import type { PlanNeed } from '#shared/contracts/plan-values'

const props = defineProps<{ need?: PlanNeed }>()
const emit = defineEmits<{ close: [] }>()

const { isOwner, applies, atCounter } = usePlan()
const slug = useOptionalTenantSlug()
const { isCompact } = useLayoutContext()

const title = computed(() => {
  if (!props.need) return 'Plans'
  return 'feature' in props.need ? 'Not in your plan' : 'Your plan\'s limit'
})

/** What a cafe without the feature can still open: reading and ending its promotions, its channels; its stamp card. */
const saved = computed(() => {
  if (atCounter.value || !slug.value || !props.need || !('feature' in props.need)) return []
  if (props.need.feature === 'stampCard') return [{ label: 'Your stamp card', icon: 'i-lucide-gift', to: tenantUrl(slug.value, '/admin/stamp-card') }]
  return props.need.feature === 'promotions'
    ? [
        { label: 'Saved promotions', icon: 'i-lucide-badge-percent', to: tenantUrl(slug.value, '/admin/promotions') },
        { label: 'Connected channels', icon: 'i-lucide-megaphone', to: tenantUrl(slug.value, '/admin/channels') },
      ]
    : []
})
</script>

<template>
  <AppModal
    :title="title"
    :description="need ? planNeedText(need) : 'What each plan includes.'"
    :fullscreen="isCompact && isOwner"
    :ui="{ content: isOwner ? 'sm:max-w-4xl' : undefined, footer: 'flex-wrap justify-end gap-2 pb-[max(env(safe-area-inset-bottom),1rem)]' }"
  >
    <template #body>
      <!-- On a phone the plans scroll: focusable, so the arrow keys scroll them too. -->
      <div
        class="space-y-4 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        data-testid="plan-window"
        :role="isOwner ? 'region' : undefined"
        :aria-label="isOwner ? 'Plans' : undefined"
        :tabindex="isOwner ? 0 : undefined"
      >
        <template v-if="isOwner">
          <PlanCards :current="applies" />
          <p class="text-sm text-muted">
            Orders never stop, on any plan. The platform team changes your plan for you.
          </p>
        </template>
        <p
          v-else
          class="text-sm text-default"
        >
          Ask the cafe's owner.
        </p>
        <div
          v-if="saved.length"
          class="space-y-2"
        >
          <p class="text-sm text-muted">
            What is already saved stays. You can still read it, and end or disconnect it.
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              v-for="link in saved"
              :key="link.to"
              v-bind="link"
              color="neutral"
              variant="outline"
              @click="emit('close')"
            />
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Close"
        color="neutral"
        variant="outline"
        @click="emit('close')"
      />
      <PlanContactButton v-if="isOwner" />
    </template>
  </AppModal>
</template>
