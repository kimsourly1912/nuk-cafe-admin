<script setup lang="ts">
/**
 * "Cancel order 042?" (the 6.5 frames, D114): a bottom sheet on phones, a dialog from `sm`, with
 * Keep order as the main button. Only while the order is unpaid (D45, D106). The sheet keeps its
 * own state: a refusal is shown here and the page reloads the order. While it is still unpaid,
 * Try again sends the same request, except at the day's limit: only the counter can cancel then.
 * A paid or cancelled update removes the cancel action.
 */
import type { Order } from '#shared/contracts/orders'
import { cancelOrder } from '../composables/useOrders'
import { formatPickupNumber } from '../utils/order'

const props = defineProps<{ order: Pick<Order, 'id' | 'version' | 'pickupNumber' | 'status'> }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ cancelled: [order: Order], changed: [] }>()

const { isCompact } = useLayoutContext()
const Modal = resolveComponent('AppModal')
const Drawer = resolveComponent('AppDrawer')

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

let attempt: Pick<Order, 'id' | 'version'> & { key: string } | undefined
watch([open, () => props.order.id], () => {
  attempt = undefined
  error.value = null
})
onScopeDispose(() => {
  attempt = undefined
})

async function confirm() {
  if (!open.value || saving.value || refused.value) return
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
  <component
    :is="isCompact ? Drawer : Modal"
    v-model:open="open"
    :title="refused ? `Order ${number}` : `Cancel order ${number}?`"
    :description="refused ? message ?? undefined : 'You haven\'t paid, so nothing is charged.'"
    :dismissible="!saving"
    :handle="isCompact || undefined"
  >
    <template #body>
      <div class="space-y-4">
        <UAlert
          v-if="message && !refused"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="message"
        />
        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <template v-if="refused">
            <UButton
              label="Close"
              color="neutral"
              variant="outline"
              class="justify-center"
              @click="open = false"
            />
          </template>
          <template v-else>
            <UButton
              :label="error ? 'Try again' : 'Cancel order'"
              color="error"
              variant="soft"
              class="justify-center"
              :loading="saving"
              @click="confirm"
            />
            <UButton
              label="Keep order"
              class="justify-center"
              :disabled="saving"
              @click="open = false"
            />
          </template>
        </div>
      </div>
    </template>
  </component>
</template>
