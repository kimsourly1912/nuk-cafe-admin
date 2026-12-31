<script setup lang="ts">
/**
 * Terms and Privacy in a cafe's account menu, signed in or not. They are the platform's pages, not
 * this cafe's: a full page load (D141).
 */
</script>

<template>
  <div class="flex gap-4 px-2 text-sm text-muted">
    <ULink
      :to="TERMS_PATH"
      external
    >
      Terms
    </ULink>
    <ULink
      :to="PRIVACY_PATH"
      external
    >
      Privacy
    </ULink>
  </div>
</template>
