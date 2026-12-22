<script setup lang="ts">
/**
 * "Cancel order 042?" (D102, the owner's frames): a reason (words required with "Other"). A paid
 * order being prepared also records how the money went back, cash or KHQR; the amount is the full
 * payment, shown as text (the server always returns all of it, Q36). A dialog; a bottom sheet on
 * phones. A changed order asks for Reload. After a lost reply, Try again sends the original request.
 */
import { formatRecordedPayment } from '~/utils/money'
import type { CancelOrderInput, CancelReason, CounterOrder, ReturnMethod } from '#shared/contracts/orders'
import { CANCEL_NOTE_MAX } from '#shared/contracts/order-values'
import { useCounterActions } from '../composables/useCounterActions'
import type { CommandFailure } from '../utils/counter'
import { commandFailure, orderNumber } from '../utils/counter'

const props = defineProps<{ order: CounterOrder | null, currentOrder: CounterOrder | null, branchId: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ cancelled: [], reload: [] }>()

const { isCompact } = useLayoutContext()
const Modal = resolveComponent('AppModal')
const Drawer = resolveComponent('AppDrawer')
const actions = useCounterActions(() => props.branchId)
const toast = useToast()

const reasons: { value: CancelReason, label: string }[] = [
  { value: 'customer_changed_mind', label: 'The customer changed their mind' },
  { value: 'item_unavailable', label: 'An item isn\'t available' },
  { value: 'other', label: 'Other' },
]
const returnItems: { value: ReturnMethod, label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'khqr', label: 'KHQR' },
]

const reason = ref<CancelReason>('customer_changed_mind')
const note = ref('')
const returnMethod = ref<ReturnMethod>('cash')
const attempt = shallowRef<{ order: CounterOrder, input: CancelOrderInput, key: string } | null>(null)
const returnTabs = computed(() => returnItems.map(item => ({ ...item, disabled: attempt.value !== null })))
const submitting = ref(false)
const failure = ref<{ kind: CommandFailure, message: string } | null>(null)
const noteError = ref<string>()

watch([open, () => props.branchId, () => props.order?.id], ([isOpen]) => {
  attempt.value = null
  if (!isOpen) return
  reason.value = 'customer_changed_mind'
  note.value = ''
  returnMethod.value = props.order?.payment?.method === 'khqr' ? 'khqr' : 'cash'
  failure.value = null
  noteError.value = undefined
})
onScopeDispose(() => {
  attempt.value = null
})

const paid = computed(() => props.order?.status === 'preparing')
const changedMeanwhile = computed(() => {
  const order = props.order
  const current = props.currentOrder
  // A queue refresh can remove a cancellation that saved while its reply was lost.
  if (!order || attempt.value) return null
  if (!current || current.id !== order.id) return 'This order isn\'t in the queue anymore.'
  if (current.version === order.version) return null
  if (!paid.value && current.status === 'preparing') return 'This order was paid. Review the payment before cancelling.'
  if (current.status === 'ready') return 'This order is ready. An owner can refund it in Reports.'
  return 'This order changed. Review it before cancelling.'
})
const refund = computed(() => {
  const payment = props.order?.payment
  if (!payment) return ''
  return formatRecordedPayment(payment)
})

const body = computed<CancelOrderInput | null>(() => (props.order
  ? { version: props.order.version, reason: reason.value, note: note.value.trim() || null, returnMethod: paid.value ? returnMethod.value : null }
  : null))

async function submit() {
  const order = props.order
  const input = body.value
  if (!open.value || !order || !input || submitting.value || changedMeanwhile.value) return
  if (!attempt.value && input.reason === 'other' && !input.note) {
    noteError.value = 'Say why the order is cancelled'
    return
  }

  const request = attempt.value ??= { order, input, key: crypto.randomUUID() }
  submitting.value = true
  failure.value = null
  try {
    const cancelled = await actions.cancel(request.order, request.input, request.key)
    if (attempt.value !== request) return
    const payment = cancelled.payment
    toast.add({
      title: `Order ${orderNumber(cancelled)} cancelled`,
      description: payment?.returnMethod
        ? `${formatRecordedPayment(payment)} returned ${payment.returnMethod === 'cash' ? 'in cash' : 'by KHQR'}.`
        : undefined,
      color: 'neutral',
      icon: 'i-lucide-circle-x',
    })
    open.value = false
    emit('cancelled')
  }
  catch (error) {
    if (attempt.value !== request) return
    failure.value = commandFailure(error, 'cancellation')
    if (failure.value.kind !== 'retry') attempt.value = null
  }
  finally {
    submitting.value = false
  }
}

function reload() {
  failure.value = null
  open.value = false
  emit('reload')
}
</script>

<template>
  <component
    :is="isCompact ? Drawer : Modal"
    v-model:open="open"
    :title="order ? `Cancel order ${orderNumber(order)}?` : 'Cancel order?'"
    :description="changedMeanwhile || attempt ? undefined : paid ? 'Choose a reason and record how the money went back.' : 'Choose a reason. This can\'t be undone.'"
    :dismissible="!submitting"
    :ui="{ footer: 'flex gap-2 justify-end' }"
  >
    <template #body>
      <UAlert
        v-if="changedMeanwhile"
        role="alert"
        color="warning"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="changedMeanwhile"
      />
      <div
        v-else
        class="space-y-4"
      >
        <div
          v-if="failure"
          role="alert"
        >
          <UAlert
            :color="failure.kind === 'retry' ? 'error' : 'warning'"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="failure.message"
            :actions="failure.kind === 'changed' ? [{ label: 'Reload', color: 'neutral', variant: 'outline', onClick: reload }] : undefined"
          />
        </div>

        <URadioGroup
          v-model="reason"
          :items="reasons"
          variant="card"
          legend="Reason"
          :disabled="Boolean(attempt)"
        />
        <UFormField
          v-if="reason === 'other'"
          label="What happened"
          :error="noteError"
          :help="`${note.length}/${CANCEL_NOTE_MAX}`"
          required
        >
          <UTextarea
            v-model="note"
            :maxlength="CANCEL_NOTE_MAX"
            :rows="2"
            autoresize
            :disabled="Boolean(attempt)"
            class="w-full"
            @update:model-value="noteError = undefined"
          />
        </UFormField>

        <section
          v-if="paid"
          aria-labelledby="money-returned"
          class="space-y-2 border-t border-default pt-4"
        >
          <h3
            id="money-returned"
            class="font-semibold text-highlighted"
          >
            Money returned
          </h3>
          <UTabs
            v-model="returnMethod"
            :items="returnTabs"
            :content="false"
            aria-label="How the money went back"
          />
          <p class="text-sm text-muted">
            <template v-if="attempt">
              Return amount <span class="font-semibold text-highlighted">{{ refund }}</span>.
            </template>
            <template v-else>
              Give back <span class="font-semibold text-highlighted">{{ refund }}</span>, the full payment.
            </template>
          </p>
        </section>
      </div>
    </template>

    <template #footer>
      <UButton
        :label="changedMeanwhile || attempt ? 'Close' : 'Keep order'"
        color="neutral"
        variant="outline"
        :disabled="submitting"
        class="max-sm:flex-1 max-sm:justify-center"
        @click="open = false"
      />
      <UButton
        v-if="!changedMeanwhile"
        :label="failure?.kind === 'retry' ? 'Try again' : paid ? `Cancel and return ${refund}` : 'Cancel order'"
        color="error"
        :loading="submitting"
        class="max-sm:flex-1 max-sm:justify-center"
        @click="submit"
      />
    </template>
  </component>
</template>
