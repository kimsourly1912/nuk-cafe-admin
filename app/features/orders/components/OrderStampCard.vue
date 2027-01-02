<script setup lang="ts">
/**
 * The stamp card under a voucher that was picked up (D348). The stamps the order gave drop in once on
 * this device, on the day; after that it is simply the customer's card. Nothing for a guest, when the
 * cafe has none, and when it can't be read.
 */
import type { Order } from '#shared/contracts/orders'
import { useCustomerAccount } from '~/features/account'
import { StampCard, StampCardButton, useShownStamps, useStampCard } from '~/features/stamps'

/** An order opened again later shows the card as it is, not as news. */
const NEWS_MS = 24 * 60 * 60 * 1000

const props = defineProps<{ order: Pick<Order, 'id' | 'completedAt'> }>()

const tenantPath = useTenantPath()
const { account, userId } = useCustomerAccount()
const { paused } = useCafePause()
const shown = useShownStamps()
const isNews = Boolean(props.order.completedAt && Date.now() - Date.parse(props.order.completedAt) < NEWS_MS && !shown.has(props.order.id))

const { data: card } = useStampCard({
  customer: () => (account.value && !paused.value ? userId.value : undefined),
  orderId: () => props.order.id,
  offer: false,
})
const newStamps = computed(() => (isNews ? card.value?.orderStamps ?? 0 : 0))
function onShown() {
  if (newStamps.value) shown.add(props.order.id)
}
</script>

<template>
  <StampCard
    v-if="card && !paused"
    :card="card"
    :new-stamps="newStamps"
    @shown="onShown"
  >
    <StampCardButton
      v-if="card.freeDrinks"
      label="Order now"
      :to="tenantPath('/')"
    />
  </StampCard>
</template>
