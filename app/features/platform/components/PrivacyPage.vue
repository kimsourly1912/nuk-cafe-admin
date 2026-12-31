<script setup lang="ts">
/** `/privacy`: the words are in `../content/privacy.ts`. */
import { PRIVACY } from '../content/privacy'
import LegalPage from './LegalPage.vue'
</script>

<template>
  <LegalPage :document="PRIVACY" />
</template>
