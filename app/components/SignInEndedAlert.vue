<script setup lang="ts">
/**
 * Above a workspace sign-in form: why the person has to sign in again (D299), in the server's words
 * ("Your sign-in has ended. …"). Nothing when they simply weren't signed in. Gone once the page is
 * left, signed in or not.
 */
const { message, clear } = useSignInEnded()
onBeforeUnmount(clear)
</script>

<template>
  <UAlert
    v-if="message"
    color="info"
    variant="subtle"
    icon="i-lucide-info"
    role="status"
    :title="message"
  />
</template>
