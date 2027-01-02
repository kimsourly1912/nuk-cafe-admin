<script setup lang="ts">
/**
 * "Cancel order 042?" (D102, the owner's frames): a reason (words required with "Other"). A paid
 * order being prepared also records how the money went back, cash or KHQR; the amount is the full
 * payment, shown as text (the server always returns all of it, Q36). A dialog; below 768px a sheet
 * from the bottom. A changed order asks for Reload. After a lost reply, Try again sends the original request,
 * also when the dialog was closed in between (`useCounterAttempts`): it then says that the first try
 * may have worked, and never asks to give the money back again.
 */
import { formatRecordedPayment } from '~/utils/money'
import type { CancelOrderInput, CancelReason, CounterOrder, ReturnMethod } from '#shared/contracts/orders'
import { CANCEL_NOTE_MAX } from '#shared/contracts/order-values'
import { useCounterActions } from '../composables/useCounterActions'
import { useCounterAttempts } from '../composables/useCounterAttempts'
import type { CommandFailure } from '../utils/counter'
import { commandFailure, orderNumber, settlesEarlierTry } from '../utils/counter'

const props = defineProps<{ order: CounterOrder | null, currentOrder: CounterOrder | null, branchId: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ cancelled: [], reload: [] }>()

const { isTablet } = useLayoutContext()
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
const attempts = useCounterAttempts<CancelOrderInput>('cancellation', () => props.branchId)
/** This order's cancellation that has no answer yet: the form shows it as sent, locked. */
const attempt = computed(() => attempts.get(props.order?.id))
const returnTabs = computed(() => returnItems.map(item => ({ ...item, disabled: attempt.value !== undefined })))
const submitting = computed(() => attempt.value?.sending ?? false)
/** Why the server refused the last press, for the order on screen. */
const refusal = ref<{ kind: CommandFailure, message: string } | null>(null)
const failure = computed(() => refusal.value ?? attempt.value?.lost ?? null)
const noteError = ref<string>()

watch([open, () => props.branchId, () => props.order?.id], ([isOpen]) => {
  if (!isOpen) return
  const sent = attempt.value?.input
  reason.value = sent?.reason ?? 'customer_changed_mind'
  note.value = sent?.note ?? ''
  returnMethod.value = sent?.returnMethod ?? (props.order?.payment?.method === 'khqr' ? 'khqr' : 'cash')
  refusal.value = null
  noteError.value = undefined
})
let disposed = false
onScopeDispose(() => {
  disposed = true
})
const isShown = (order: CounterOrder) => !disposed && open.value && props.order?.id === order.id

/** A sent cancellation is about the order as it was then. */
const target = computed(() => attempt.value?.order ?? props.order)
const paid = computed(() => target.value?.status === 'preparing')
/** Paid with a free drink alone (D348): no money to give back, so nothing to ask. It is recorded as cash. */
const owesMoney = computed(() => paid.value && target.value?.payment?.amountMinor !== 0)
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
  const payment = target.value?.payment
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

  const previous = attempt.value
  const request = previous
    ? { ...previous, sending: true, lost: null }
    : { branchId: props.branchId, order, input, key: crypto.randomUUID(), sending: true, lost: null }
  /** The branch or the session changed meanwhile: the answer is nobody's here anymore. */
  const isKept = () => attempts.get(order.id)?.key === request.key
  attempts.save(request)
  refusal.value = null
  try {
    const cancelled = await actions.cancel(request.order, request.input, request.key)
    if (!isKept()) return
    attempts.remove(order.id)
    if (disposed) return
    const payment = cancelled.payment
    toast.add({
      title: `Order ${orderNumber(cancelled)} cancelled`,
      description: payment?.returnMethod && payment.amountMinor
        ? `${formatRecordedPayment(payment)} returned ${payment.returnMethod === 'cash' ? 'in cash' : 'by KHQR'}.`
        : undefined,
      color: 'neutral',
      icon: 'i-lucide-circle-x',
    })
    if (!isShown(order)) return
    open.value = false
    emit('cancelled')
  }
  catch (error) {
    if (!isKept()) return
    const problem = commandFailure(error, 'cancellation')
    if (problem.kind === 'retry') attempts.save({ ...request, sending: false, lost: problem })
    else if (previous && !settlesEarlierTry(error)) attempts.save(previous)
    else attempts.remove(order.id)
    if (isShown(order)) {
      if (problem.kind !== 'retry') refusal.value = problem
    }
    else if (!isSilentError(ApiError.from(error))) {
      attempts.notify(order, problem)
    }
  }
}

function reload() {
  refusal.value = null
  open.value = false
  emit('reload')
}
</script>

<template>
  <component
    :is="isTablet ? Modal : Drawer"
    v-model:open="open"
    :title="order ? `Cancel order ${orderNumber(order)}?` : 'Cancel order?'"
    :description="changedMeanwhile || attempt ? undefined : owesMoney ? 'Choose a reason and record how the money went back.' : 'Choose a reason. This can\'t be undone.'"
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
            :description="attempt ? (owesMoney ? 'The first try may have worked. Don\'t give the money back a second time.' : 'The first try may have worked.') : undefined"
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
          v-if="owesMoney"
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
        class="max-md:flex-1 max-md:justify-center"
        @click="open = false"
      />
      <UButton
        v-if="!changedMeanwhile"
        :label="attempt && !submitting ? 'Try again' : owesMoney ? `Cancel and return ${refund}` : 'Cancel order'"
        color="error"
        :loading="submitting"
        class="max-md:flex-1 max-md:justify-center"
        @click="submit"
      />
    </template>
  </component>
</template>
