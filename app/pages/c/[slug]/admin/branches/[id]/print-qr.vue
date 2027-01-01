<script setup lang="ts">
import PrintQrPage from '~/features/branches/components/PrintQrPage.vue'

definePageMeta({ title: 'Print QR codes', permission: 'branch:update' })

const route = useRoute()
const id = computed(() => String(route.params.id))
</script>

<template>
  <PrintQrPage
    :key="id"
    :branch-id="id"
  />
</template>
