<script setup lang="ts">
import CounterNewOrderPage from '~/features/counter/components/CounterNewOrderPage.vue'

definePageMeta({ layout: 'counter', title: 'New order', branchPermission: 'order:create' })
</script>

<template>
  <CounterNewOrderPage />
</template>
