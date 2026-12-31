<script setup lang="ts">
/** `/terms`: the words are in `../content/terms.ts`. */
import { TERMS } from '../content/terms'
import LegalPage from './LegalPage.vue'
</script>

<template>
  <LegalPage :document="TERMS" />
</template>
