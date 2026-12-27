<script setup lang="ts">
import LooksPage from '~/features/branches/components/LooksPage.vue'

definePageMeta({ title: 'Furniture looks', permission: 'furniture:manage', studio: true })
</script>

<template>
  <LooksPage />
</template>
