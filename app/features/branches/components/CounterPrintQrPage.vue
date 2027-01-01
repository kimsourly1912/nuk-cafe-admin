<script setup lang="ts">
/**
 * A manager's QR codes to print on the counter (`/counter/<branchId>/print-qr`, D198, D339): the
 * admin's page for the branch in the path, on the counter's API (`table: ['manage']` there).
 */
import PrintQrPage from './PrintQrPage.vue'

const branchId = String(useRoute().params.branchId ?? '')

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <!-- The counter layout has no dashboard shell, which the panel expects (CounterReportsPage). -->
  <UDashboardGroup
    unit="rem"
    class="bg-default print:static print:block print:overflow-visible"
  >
    <PrintQrPage
      :branch-id="branchId"
      surface="counter"
    />
  </UDashboardGroup>
</template>
