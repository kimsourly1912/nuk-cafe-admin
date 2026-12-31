<script setup lang="ts">
import TermsPage from '~/features/platform/components/TermsPage.vue'

// Public and the platform's, never a cafe's, like the site's root (D221).
definePageMeta({ layout: 'shop', title: 'Terms of use · Angder' })
useSeoMeta({ description: 'The rules for ordering from a cafe with Angder and for running a cafe on it.' })
</script>

<template>
  <TermsPage />
</template>
