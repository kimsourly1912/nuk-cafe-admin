<script setup lang="ts">
/**
 * "Add 1 order from this device to your account?" (D317), after a guest's browser signs in on the
 * customer site. Nothing moves until the person says yes: the phone may be shared. No, or no
 * answer, moves nothing. Also asked when an order sent before signing in never got its answer
 * (`uncertain`): it may still be on its way, and a yes makes it follow.
 */
import { useCustomerAccount } from '../composables/useCustomerAccount'
import { useAnswerGuestOrders } from '../composables/useGuestOrders'

const props = defineProps<{ uncertain: boolean }>()
/** The orders aren't this person's: nothing here may speak of them again. */
const emit = defineEmits<{ declined: [] }>()

const { account } = useCustomerAccount()
const answer = useAnswerGuestOrders()

const count = computed(() => account.value?.guestOrders ?? null)
const title = computed(() => {
  if (count.value) return `Add ${pluralize(count.value, ['order', 'orders'])} from this device to your account?`
  return count.value === 0 && props.uncertain ? 'Add the order sent from this device to your account?' : null
})

async function reply(add: boolean) {
  const result = await answer.execute({ add })
  if (result.ok && !add) emit('declined')
}
</script>

<template>
  <UAlert
    v-if="title"
    role="region"
    aria-label="Orders from this device"
    color="info"
    variant="subtle"
    icon="i-lucide-receipt"
    :title="title"
    description="Placed here before you signed in. If they aren't yours, choose No: they stay out of your account and can't be opened on this device."
    :actions="[
      { label: 'Add to my account', loading: answer.pending, onClick: () => reply(true) },
      { label: 'No', color: 'neutral', variant: 'outline', disabled: answer.pending, onClick: () => reply(false) },
    ]"
  />
</template>
