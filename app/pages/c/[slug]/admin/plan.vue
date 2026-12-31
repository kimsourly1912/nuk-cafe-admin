<script setup lang="ts">
import PlanPage from '~/features/plan/components/PlanPage.vue'

definePageMeta({ title: 'Plan', permission: 'plan:read' })
</script>

<template>
  <PlanPage />
</template>
