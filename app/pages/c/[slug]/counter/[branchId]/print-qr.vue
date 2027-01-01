<script setup lang="ts">
import CounterPrintQrPage from '~/features/branches/components/CounterPrintQrPage.vue'

definePageMeta({ layout: 'counter', title: 'Print QR codes', branchPermission: 'table:manage' })
</script>

<template>
  <CounterPrintQrPage />
</template>
