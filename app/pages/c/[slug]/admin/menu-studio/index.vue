<script setup lang="ts">
import DesignListPage from '~/features/menu-designs/components/DesignListPage.vue'

definePageMeta({ title: 'Menu Studio', permission: 'menu:read', menuStudio: true })
</script>

<template>
  <DesignListPage />
</template>
