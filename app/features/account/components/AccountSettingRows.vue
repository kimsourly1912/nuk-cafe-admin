<script setup lang="ts">
/** The account page's rows for everyone, signed in or not (D341): Appearance, Terms and Privacy. */
import AccountRow from './AccountRow.vue'
import AppearanceChoice from './AppearanceChoice.vue'
</script>

<template>
  <div class="py-3">
    <!-- Its buttons are padded: lined up with the rows -->
    <AppearanceChoice class="-mx-2" />
  </div>
  <!-- The platform's pages, not this cafe's: a full page load (D141). -->
  <AccountRow
    label="Terms"
    icon="i-lucide-file-text"
    :to="TERMS_PATH"
    external
  />
  <AccountRow
    label="Privacy"
    icon="i-lucide-shield"
    :to="PRIVACY_PATH"
    external
  />
</template>
