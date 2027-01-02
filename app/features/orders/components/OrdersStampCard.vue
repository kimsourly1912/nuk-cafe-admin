<script setup lang="ts">
/**
 * The stamp card on Orders (D348): the customer's own, or for a guest what the cafe offers with Sign in,
 * which comes back here. Nothing while it loads, when the cafe has none, when it can't be read and while
 * the platform has paused the cafe.
 */
import { accountLink, ACCOUNT_PATHS, useCustomerAccount } from '~/features/account'
import { StampCard, StampCardButton, useStampCard } from '~/features/stamps'

const tenantPath = useTenantPath()
const route = useRoute()
const { account, userId, known } = useCustomerAccount()
const { paused } = useCafePause()
const { data: card } = useStampCard({
  customer: () => (known.value && !paused.value ? (account.value ? userId.value : null) : undefined),
})
</script>

<template>
  <StampCard
    v-if="card && !paused"
    :card="card"
    :guest="card.guest"
    class="motion-safe:animate-settle"
  >
    <StampCardButton
      v-if="card.guest"
      label="Sign in to start"
      :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
    />
    <StampCardButton
      v-else-if="card.freeDrinks"
      label="Order now"
      :to="tenantPath('/')"
    />
  </StampCard>
</template>
