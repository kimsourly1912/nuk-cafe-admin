<script setup lang="ts">
/**
 * "Cancel order 042?" (D114, D348): a question in the middle of the screen at every width, like
 * `ConfirmDialog`. Only while the order is unpaid (D45, D106). It isn't `useConfirm`, because it
 * stays open for the answer: a refusal is shown here and the page reloads the order. While it is
 * still unpaid, Try again sends the same request, except at the day's limit: only the counter can
 * cancel then. A paid or cancelled update removes the cancel action.
 *
 * It can open right under the finger that tapped Cancel order on the page: for 0.7 s (the counter's
 * pause too, D344) a second tap neither cancels nor closes it.
 */
import { useTimeoutFn } from '@vueuse/core'
import type { Order } from '#shared/contracts/orders'
import { cancelOrder } from '../composables/useOrders'
import { formatPickupNumber } from '../utils/order'

const props = defineProps<{ order: Pick<Order, 'id' | 'version' | 'pickupNumber' | 'status'> }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ cancelled: [order: Order], changed: [] }>()

const number = computed(() => formatPickupNumber(props.order.pickupNumber))
const saving = ref(false)
const error = ref<ApiError | null>(null)
// The order is unchanged, but trying again can't work before midnight (D325).
const limitReached = computed(() => error.value?.code === 'DAILY_LIMIT_REACHED')
const refused = computed(() => props.order.status !== 'awaiting_payment' || error.value?.kind === 'conflict' || limitReached.value)
const message = computed(() => {
  if (error.value?.kind === 'conflict') return getErrorMessage(error.value)
  if (props.order.status === 'cancelled') return `Order ${number.value} is already cancelled.`
  if (props.order.status !== 'awaiting_payment') return `Order ${number.value} is paid now, so it can't be cancelled here. Ask at the counter.`
  return error.value ? getErrorMessage(error.value) : null
})

/** Just opened: a finger may still be tapping. */
const settling = ref(false)
const { start: settle } = useTimeoutFn(() => {
  settling.value = false
}, 700, { immediate: false })
watch(open, (isOpen) => {
  settling.value = isOpen
  if (isOpen) settle()
}, { immediate: true, flush: 'sync' })

let attempt: Pick<Order, 'id' | 'version'> & { key: string } | undefined
watch([open, () => props.order.id], () => {
  attempt = undefined
  error.value = null
})
onScopeDispose(() => {
  attempt = undefined
})

async function confirm() {
  if (!open.value || settling.value || saving.value || refused.value) return
  const { id, version } = props.order
  // A retry sends the original version and key, even if the page refreshed.
  const request = attempt ??= { id, version, key: crypto.randomUUID() }
  saving.value = true
  error.value = null
  try {
    const cancelled = await cancelOrder(request, request.key)
    if (attempt !== request) return
    open.value = false
    emit('cancelled', cancelled)
  }
  catch (failure) {
    if (attempt !== request) return
    error.value = ApiError.from(failure)
    if (error.value?.kind === 'conflict') emit('changed')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <AppModal
    v-model:open="open"
    :title="refused ? `Order ${number}` : `Cancel order ${number}?`"
    :description="refused ? message ?? undefined : 'You haven\'t paid, so nothing is charged.'"
    :close="false"
    :dismissible="!saving && !settling"
    @back="saving || (open = false)"
  >
    <template
      v-if="message && !refused"
      #body
    >
      <UAlert
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="message"
      />
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          v-if="refused"
          label="Close"
          color="neutral"
          variant="outline"
          @click="open = false"
        />
        <template v-else>
          <UButton
            label="Keep order"
            color="neutral"
            variant="outline"
            :disabled="saving"
            @click="open = false"
          />
          <UButton
            :label="error ? 'Try again' : 'Cancel order'"
            color="error"
            :loading="saving"
            :disabled="settling"
            @click="confirm"
          />
        </template>
      </div>
    </template>
  </AppModal>
</template>
