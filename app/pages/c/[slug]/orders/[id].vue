<script setup lang="ts">
import OrderPage from '~/features/orders/components/OrderPage.vue'

definePageMeta({ layout: 'shop', title: 'Your order', customerNav: true })
</script>

<template>
  <OrderPage />
</template>
