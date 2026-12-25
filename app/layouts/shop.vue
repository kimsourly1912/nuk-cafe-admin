<script setup lang="ts">
/**
 * The customer site's shell (D93): no sidebar; each page brings its own header. On a cafe's pages it
 * asks whether orders placed here as a guest join the account that signed in (D317).
 */
import { GuestOrdersQuestion } from '~/features/account'
import { useCheckoutAttempt } from '~/features/menu'

const slug = useOptionalTenantSlug()
const { uncertain, clear } = useCheckoutAttempt()
</script>

<template>
  <div class="min-h-dvh bg-default">
    <GuestOrdersQuestion
      v-if="slug"
      :uncertain="uncertain"
      class="rounded-none"
      @declined="clear()"
    />
    <slot />
  </div>
</template>
