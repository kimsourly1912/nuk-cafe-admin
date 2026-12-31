<script setup lang="ts">
/**
 * "Contact us on Telegram" (D328), from the one public setting `contact.telegram`. Nothing at all
 * while the setting is empty: no dead link. Attributes (color, size) go to the button.
 */
const url = telegramContactUrl(useRuntimeConfig().public.contact.telegram)
</script>

<template>
  <UButton
    v-if="url"
    label="Contact us on Telegram"
    icon="i-lucide-send"
    :to="url"
    target="_blank"
    external
  />
</template>
