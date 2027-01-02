<script setup lang="ts">
/**
 * "Refund order #042?" (D233): the cafe's owner records that a ready or completed order's money went
 * back. The full payment always (shown as text, in riel when it was paid in riel), how it went back
 * (Cash or KHQR, starting from how it was paid) and why, in the owner's words. A ready order is also
 * cancelled. Open via `useOverlay().create(RefundOrderModal)`; emits `close(order)` with the order
 * as it is now, or `close()`. A refusal stays here, with Reload when the order changed meanwhile.
 * One idempotency key per request: a retry of the same one never records the refund twice.
 */
import { formatRecordedPayment } from '~/utils/money'
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { ReturnMethod } from '#shared/contracts/orders'
import { CANCEL_NOTE_MAX, REFUND_DAYS, refundOrderSchema } from '#shared/contracts/orders'
import type { OrderHistoryDetail } from '#shared/contracts/reports'
import type { RefundRequest } from '../composables/useReports'
import { useRefundOrder } from '../composables/useReports'
import { useRefundWindow } from '../composables/useRefundWindow'
import { orderNumber } from '../utils/display'

const props = defineProps<{ order: OrderHistoryDetail }>()
const emit = defineEmits<{ 'close': [refunded?: OrderHistoryDetail], 'update:open': [open: boolean] }>()

const schema = v.object({ returnMethod: refundOrderSchema.entries.returnMethod, note: refundOrderSchema.entries.note })
type RefundForm = { returnMethod: ReturnMethod, note: string }

const start = (): RefundForm => ({ returnMethod: props.order.payment.method === 'khqr' ? 'khqr' : 'cash', note: '' })
const state = reactive<RefundForm>(start())
const saving = ref(false)
const { isCompact: fullscreen } = useLayoutContext()
const unsaved = useModalUnsavedChanges(state, { initial: start(), paused: saving, close: () => emit('close') })

const form = useTemplateRef('form')
useFormErrorRecheck(form)
useSubmitShortcut(() => form.value?.submit())

const returnItems: { value: ReturnMethod, label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'khqr', label: 'KHQR' },
]

const amount = computed(() => {
  const payment = props.order.payment
  return formatRecordedPayment({ ...payment, amountMinor: payment.amountMinor ?? props.order.totalMinor })
})
/** A free drink covered it all (D348): nothing to give back, but the order and its stamps are. Recorded as cash. */
const owesMoney = computed(() => props.order.payment.amountMinor !== 0)
const ready = computed(() => props.order.status === 'ready')

const refund = useRefundOrder()
const { expired, checkExpired } = useRefundWindow(() => props.order.payment.collectedAt)
const lastError = shallowRef<ApiError>()
// A missing reply can hide a committed refund. Keep the original body and key for the check.
const unconfirmed = shallowRef<RefundRequest>()
const windowClosed = computed(() => expired.value || lastError.value?.code === 'REFUND_TOO_LATE')
const reloadNeeded = computed(() => lastError.value?.code === 'ORDER_CHANGED' || lastError.value?.code === 'ORDER_NOT_REFUNDABLE')
const blocked = computed(() => Boolean(unconfirmed.value) || windowClosed.value || reloadNeeded.value)

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  if (saving.value || blocked.value || checkExpired()) return
  await record({ order: props.order, body: { version: props.order.version, ...data }, idempotencyKey: crypto.randomUUID() })
}

async function record(request: RefundRequest) {
  if (saving.value) return
  saving.value = true
  try {
    const result = await refund.execute(request)
    if (result.ok) {
      unsaved.markClean()
      emit('close', result.data)
    }
    else if (result.status === 'error') {
      lastError.value = result.error
      if (result.error.retryable) unconfirmed.value = request
      else if (reloadNeeded.value || result.error.code === 'REFUND_TOO_LATE') unconfirmed.value = undefined
    }
  }
  finally {
    saving.value = false
  }
}

function checkRefund() {
  if (unconfirmed.value) return record(unconfirmed.value)
}

/** The order changed meanwhile: close, and the panel reads it again. */
function reload() {
  unsaved.markClean()
  emit('close')
}
</script>

<template>
  <AppModal
    :title="`Refund order ${orderNumber(order.pickupNumber)}?`"
    :description="blocked ? undefined : `${owesMoney ? 'Record the money you gave back. ' : ''}${ready ? 'The order is also cancelled and leaves the counter.' : 'The order stays completed.'}`"
    :fullscreen="fullscreen"
    :dismissible="!saving"
    :close="!saving"
    :ui="{ footer: 'pb-[max(env(safe-area-inset-bottom),1rem)]' }"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <UForm
        id="refund-order-form"
        ref="form"
        :schema="schema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving || blocked"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UAlert
          v-if="unconfirmed"
          role="alert"
          color="warning"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Couldn’t confirm the refund"
          description="The refund may already be recorded. Check the original request before returning any more money."
        />
        <UAlert
          v-else-if="windowClosed && !reloadNeeded"
          role="alert"
          color="warning"
          variant="subtle"
          icon="i-lucide-clock"
          title="Refund window closed"
          :description="`Refunds can be recorded within ${REFUND_DAYS} days of payment.`"
        />
        <UAlert
          v-else-if="lastError"
          role="alert"
          :color="reloadNeeded ? 'warning' : 'error'"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="reloadNeeded ? 'Review the order' : 'Refund request refused'"
          :description="lastError.message"
          :actions="reloadNeeded ? [{ label: 'Reload', color: 'neutral', variant: 'outline', onClick: reload }] : undefined"
        />
        <p
          v-if="!blocked"
          class="text-sm"
        >
          <template v-if="owesMoney">
            Give back <span class="font-semibold text-highlighted">{{ amount }}</span>, the full payment.
          </template>
          <template v-else>
            Nothing was paid, so there is no money to give back.
          </template>
          <span class="text-muted">Refunds are recorded within {{ REFUND_DAYS }} days of payment and count in reports on the day you record them.</span>
        </p>
        <UFormField
          v-if="owesMoney"
          label="How the money went back"
          name="returnMethod"
          required
        >
          <UTabs
            v-model="state.returnMethod"
            :items="returnItems"
            :content="false"
            :disabled="saving || blocked"
            aria-label="How the money went back"
          />
        </UFormField>
        <UFormField
          label="Why"
          name="note"
          required
          :help="`${state.note.length}/${CANCEL_NOTE_MAX}`"
        >
          <UTextarea
            v-model="state.note"
            :maxlength="CANCEL_NOTE_MAX"
            :rows="2"
            autoresize
            autofocus
            placeholder="For example: wrong drink, the customer complained"
            class="w-full"
          />
        </UFormField>
      </UForm>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          :label="blocked ? 'Close' : 'Keep order'"
          color="neutral"
          variant="outline"
          :disabled="saving"
          class="max-sm:flex-1 max-sm:justify-center"
          @click="unsaved.requestClose()"
        />
        <UButton
          v-if="unconfirmed"
          label="Check refund"
          :loading="saving"
          class="max-sm:flex-1 max-sm:justify-center"
          @click="checkRefund"
        />
        <UButton
          v-else
          type="submit"
          form="refund-order-form"
          :label="owesMoney ? `Refund ${amount}` : 'Refund order'"
          color="error"
          :loading="saving"
          :disabled="blocked"
          class="max-sm:flex-1 max-sm:justify-center"
        />
      </div>
    </template>
  </AppModal>
</template>
