<script setup lang="ts">
/**
 * Free, Regular and Business side by side (D328): price, limits and features, all from
 * `shared/contracts/plan-values.ts`. The home page and the plan window show it; `current` marks the
 * cafe's own plan. It follows the width it is given, not the screen's.
 */
import type { PlanId } from '#shared/contracts/plan-values'

defineProps<{ current?: PlanId }>()
</script>

<template>
  <div class="@container">
    <ul class="grid gap-4 @2xl:grid-cols-3">
      <li
        v-for="plan in planCards"
        :key="plan.id"
        :data-testid="`plan-${plan.id}`"
      >
        <UCard
          variant="outline"
          class="h-full"
          :class="plan.id === current && 'ring-2 ring-primary'"
        >
          <div class="space-y-4">
            <div class="space-y-1">
              <div class="flex min-h-6 flex-wrap items-center gap-2">
                <h3 class="font-semibold text-highlighted">
                  {{ plan.name }}
                </h3>
                <UBadge
                  v-if="plan.id === current"
                  label="Current plan"
                  variant="subtle"
                />
              </div>
              <p class="text-sm text-muted">
                <span class="text-2xl font-semibold text-highlighted tabular-nums">{{ plan.price }}</span> a month
              </p>
            </div>
            <ul class="space-y-1 text-sm text-default">
              <li
                v-for="limit in plan.limits"
                :key="limit"
              >
                {{ limit }}
              </li>
            </ul>
            <ul class="space-y-2 text-sm">
              <li
                v-for="feature in plan.features"
                :key="feature.text"
                class="flex items-start gap-2"
                :class="feature.included ? 'text-default' : 'text-muted'"
              >
                <UIcon
                  :name="feature.included ? 'i-lucide-check' : 'i-lucide-minus'"
                  class="mt-0.5 size-4 shrink-0"
                  :class="feature.included && 'text-success'"
                />
                <span><span
                  v-if="!feature.included"
                  class="sr-only"
                >Not included: </span>{{ feature.text }}</span>
              </li>
            </ul>
          </div>
        </UCard>
      </li>
    </ul>
  </div>
</template>
