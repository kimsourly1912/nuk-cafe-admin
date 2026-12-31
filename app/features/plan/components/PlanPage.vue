<script setup lang="ts">
/**
 * Plan (`/admin/plan`, D328): the cafe's plan, its last paid day, the extra days once they run, and
 * what the cafe uses of it. For the owner only, and read only: the platform team changes a plan.
 */
import { PLANS } from '#shared/contracts/plan-values'
import { lockedCount, lockedLines, planStateDetail, planTitle, STATE_BADGES, usageText } from '../utils/plan-text'

const { data: plan, error, refresh, refreshing } = useCafePlan()
const { paused } = useCafePause()
const planWindow = usePlanWindow()
const detail = computed(() => plan.value && planStateDetail(plan.value))
const locked = computed(() => plan.value && lockedCount(plan.value))
</script>

<template>
  <UDashboardPanel
    id="plan"
    class="page-narrow"
  >
    <template #header>
      <UDashboardNavbar title="Plan">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <PlanContactButton />
        </template>
      </UDashboardNavbar>
      <RefreshBar :active="refreshing" />
    </template>

    <template #body>
      <ApiErrorAlert
        v-if="error && !plan"
        :error="error"
        title="Could not load the plan"
        @retry="refresh()"
      />
      <UAlert
        v-else-if="paused"
        color="info"
        variant="subtle"
        icon="i-lucide-info"
        title="The plan can't be shown while the cafe is paused."
      />
      <ListSkeleton
        v-else-if="!plan"
        label="Loading the plan…"
        :count="2"
      />
      <div
        v-else
        class="space-y-6"
      >
        <UCard
          as="section"
          variant="outline"
          aria-labelledby="plan-now"
          data-testid="cafe-plan"
        >
          <template #header>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="plan-now"
                class="flex flex-wrap items-center gap-2 font-semibold text-highlighted"
              >
                {{ planTitle(plan) }}
                <UBadge
                  :label="STATE_BADGES[plan.state].label"
                  :color="STATE_BADGES[plan.state].color"
                  variant="subtle"
                />
              </h2>
              <UButton
                label="Compare plans"
                color="neutral"
                variant="outline"
                size="sm"
                aria-haspopup="dialog"
                @click="planWindow.open()"
              />
            </div>
          </template>
          <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            <div>
              <dt class="text-muted">
                Last paid day
              </dt>
              <dd class="font-medium text-highlighted">
                {{ plan.paidUntil ? formatDay(plan.paidUntil) : 'No end' }}
              </dd>
            </div>
            <div v-if="plan.state === 'extra_days' && plan.extraDaysUntil">
              <dt class="text-muted">
                Last extra day
              </dt>
              <dd class="font-medium text-highlighted">
                {{ formatDay(plan.extraDaysUntil) }}
              </dd>
            </div>
            <div v-if="plan.state === 'ended'">
              <dt class="text-muted">
                Works now
              </dt>
              <dd class="font-medium text-highlighted">
                {{ PLANS[plan.applies].name }}
              </dd>
            </div>
          </dl>
          <p
            v-if="detail"
            class="mt-3 text-sm text-default"
          >
            {{ detail }}
          </p>
        </UCard>

        <UAlert
          v-if="locked"
          color="warning"
          variant="subtle"
          icon="i-lucide-lock"
          :title="`Locked now: ${locked}`"
          data-testid="plan-locked"
        >
          <template #description>
            <p
              v-for="line in lockedLines(plan)"
              :key="line"
              class="not-first:mt-2"
            >
              {{ line }}
            </p>
          </template>
        </UAlert>

        <section
          class="space-y-3"
          aria-labelledby="plan-usage"
        >
          <h2
            id="plan-usage"
            class="font-semibold text-highlighted"
          >
            In use
          </h2>
          <dl class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatCard
              label="Branches"
              :value="usageText(plan.usage.branches, plan.limits.branches)"
              icon="i-lucide-map-pin"
            />
            <StatCard
              label="Staff"
              :value="usageText(plan.usage.staff, plan.limits.staff)"
              icon="i-lucide-users"
            />
            <StatCard
              label="Paid orders this month"
              :value="usageText(plan.usage.paidOrdersThisMonth, plan.limits.ordersPerMonth)"
              icon="i-lucide-receipt-text"
            />
          </dl>
          <p class="text-sm text-muted">
            One owner isn't counted as staff. Orders never stop at an open branch, on any plan.
          </p>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
