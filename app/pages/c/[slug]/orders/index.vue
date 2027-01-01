<script setup lang="ts">
import OrdersPage from '~/features/orders/components/OrdersPage.vue'

definePageMeta({ layout: 'shop', title: 'Your orders', customerNav: true })
</script>

<template>
  <OrdersPage />
</template>
