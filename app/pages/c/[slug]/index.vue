<script setup lang="ts">
import MenuPage from '~/features/menu/components/MenuPage.vue'

definePageMeta({ layout: 'shop', title: 'Menu', customerNav: true, scrollToTop: to => startsAtTop(to.params.slug) })
</script>

<template>
  <MenuPage />
</template>
