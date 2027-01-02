<script setup lang="ts">
import OrdersPage from '~/features/orders/components/OrdersPage.vue'

definePageMeta({ layout: 'shop', title: 'Orders', customerNav: true })
</script>

<template>
  <OrdersPage />
</template>
