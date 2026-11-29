<script setup lang="ts">
import CafeRequestDetailPage from '~/features/platform/components/CafeRequestDetailPage.vue'

definePageMeta({ layout: 'platform', title: 'Request' })

const route = useRoute()
const id = computed(() => String(route.params.id))
</script>

<template>
  <CafeRequestDetailPage
    :id="id"
    :key="id"
  />
</template>
