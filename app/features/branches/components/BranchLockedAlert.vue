<script setup lang="ts">
/**
 * Why branches are locked (D328), over the list or, with `one`, on a locked branch's own page. The
 * plan's branch limit comes with the owner's plan; until it is known the reason stands without it.
 */
defineProps<{ one?: boolean }>()

const tenantPath = useTenantPath()
const { data: plan } = useCafePlan()
const reason = computed(() => (plan.value
  ? `The cafe's plan has ${pluralize(plan.value.limits.branches, ['branch', 'branches'])}, and the ones added first stay open.`
  : 'The cafe has more branches than its plan.'))
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-lock"
    :title="one ? 'This branch is locked' : 'Some branches are locked'"
    :description="`${reason} A locked branch takes no new orders: its counter only finishes the orders it already has, and its settings and tables can be read, not changed. Nothing is deleted: it opens by itself when the plan has room again.`"
    :actions="[{ label: 'See your plan', to: tenantPath('/admin/plan'), color: 'neutral', variant: 'outline' }]"
    data-testid="branch-locked"
  />
</template>
