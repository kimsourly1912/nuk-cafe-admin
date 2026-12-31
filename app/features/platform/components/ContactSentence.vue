<script setup lang="ts">
/**
 * A sentence that ends with our contact email, from the one public setting `contact.email`. While the
 * setting is empty, a fixed sentence takes its place: never an invented address.
 */
defineProps<{
  /** The sentence up to the address: "You can write to us at". */
  before: string
}>()

const email = contactEmailAddress(useRuntimeConfig().public.contact.email)
</script>

<template>
  <span v-if="email">{{ before }} <ULink
    :to="`mailto:${email}`"
    class="font-medium text-primary underline wrap-anywhere"
  >{{ email }}</ULink>.</span>
  <span v-else>Our contact email will be added here before the first cafe opens.</span>
</template>
