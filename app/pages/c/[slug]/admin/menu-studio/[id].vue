<script setup lang="ts">
import DesignEditorPage from '~/features/menu-designs/components/DesignEditorPage.vue'

definePageMeta({ title: 'Menu Studio', layout: false, permission: 'menu:read', menuStudio: true })

const route = useRoute()
const id = computed(() => String(route.params.id))
</script>

<template>
  <DesignEditorPage
    :id="id"
    :key="id"
  />
</template>
