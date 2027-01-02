<script setup lang="ts">
/**
 * The customer site's shell (D93): no sidebar; each page brings its own header. On a cafe's pages it
 * asks whether orders placed here as a guest join the account that signed in (D317), and on phones
 * shows the bottom bar where the page asks for it (`customerNav` in its meta, D341).
 */
import { GuestOrdersQuestion } from '~/features/account'
import { useCheckoutAttempt } from '~/features/menu'
import { CustomerNav } from '~/features/orders'

const slug = useOptionalTenantSlug()
const route = useRoute()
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
    <CustomerNav v-if="slug && route.meta.customerNav" />
  </div>
</template>
