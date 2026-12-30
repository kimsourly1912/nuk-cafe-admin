<script setup lang="ts">
/**
 * A cafe's plan on its page in the console (D328): which one, until when, whether it still applies
 * and this month's paid orders. The server says what applies now. Nothing is limited by it yet.
 */
import type { TenantDetail } from '#shared/contracts/tenants'
import { useCafeMutations } from '../composables/useCafes'
import { ordersThisMonthText, PLAN_STATE_BADGES, planName, planStateText } from '../schemas/plan'
import CafePlanModal from './CafePlanModal.vue'

const props = defineProps<{ cafe: TenantDetail }>()

const { updatePlan } = useCafeMutations()
const planModal = useOverlay().create(CafePlanModal)
const plan = computed(() => props.cafe.plan)
const badge = computed(() => PLAN_STATE_BADGES[plan.value.state])
</script>

<template>
  <UCard
    variant="outline"
    data-testid="plan-card"
  >
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <h2 class="flex flex-wrap items-center gap-2 font-semibold text-highlighted">
          Plan
          <UBadge
            :label="badge.label"
            :color="badge.color"
            variant="subtle"
          />
        </h2>
        <UButton
          label="Change plan"
          icon="i-lucide-pencil"
          color="neutral"
          variant="outline"
          size="sm"
          class="shrink-0"
          :disabled="updatePlan.isPending(cafe.id)"
          @click="planModal.open({ cafe })"
        />
      </div>
    </template>
    <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm lg:grid-cols-4">
      <div>
        <dt class="text-muted">
          Plan
        </dt>
        <dd class="font-medium text-highlighted">
          {{ planName(plan) }}
        </dd>
      </div>
      <div>
        <dt class="text-muted">
          Paid until
        </dt>
        <dd class="text-highlighted">
          {{ plan.paidUntil ? formatDay(plan.paidUntil) : 'No end' }}
        </dd>
      </div>
      <div>
        <dt class="text-muted">
          Extra branches
        </dt>
        <dd class="text-highlighted tabular-nums">
          {{ plan.extraBranches || 'None' }}
        </dd>
      </div>
      <div>
        <dt class="text-muted">
          Orders this month
        </dt>
        <dd class="text-highlighted tabular-nums">
          {{ ordersThisMonthText(cafe) }}
        </dd>
      </div>
    </dl>
    <p
      v-if="planStateText(plan)"
      class="mt-3 text-sm text-default"
    >
      {{ planStateText(plan) }}
    </p>
  </UCard>
</template>
