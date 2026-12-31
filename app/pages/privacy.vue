<script setup lang="ts">
import PrivacyPage from '~/features/platform/components/PrivacyPage.vue'

// Public and the platform's, never a cafe's, like the site's root (D221).
definePageMeta({ layout: 'shop', title: 'Privacy · Angder' })
useSeoMeta({ description: 'What Angder keeps about you, why, who can see it and how long it is kept.' })
</script>

<template>
  <PrivacyPage />
</template>
