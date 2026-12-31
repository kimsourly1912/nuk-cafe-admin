<script setup lang="ts">
/**
 * Change a cafe's plan (D328): the plan, its last paid day, extra branches and a note for the
 * platform's history. A renewal's date is suggested by the server. What the cafe has over the chosen
 * plan's limits, and the branches and staff that saving it would lock, are shown first: a smaller plan
 * can't be saved while that answer failed. Saving asks for the password again (D246). Saved at the
 * plan's own version: when another super admin saved first, the dialog keeps what was typed and
 * shows the plan as it is.
 */
import type { TenantDetail } from '#shared/contracts/tenants'
import { MAX_EXTRA_BRANCHES, PLAN_NOTE_MAX } from '#shared/contracts/plans'
import { useCafeMutations, usePlanPreview } from '../composables/useCafes'
import type { PlanForm } from '../schemas/plan'
import { extraBranchPrice, locksCount, locksNames, monthlyPrice, overLimits, planChoices, planFormSchema, planName, planText, samePlan, smallerPlan, toPlanBody, toPlanForm } from '../schemas/plan'
import { latestAfter } from '../utils/read-back'

const props = defineProps<{ cafe: TenantDetail }>()
const emit = defineEmits<{ 'close': [saved: boolean], 'update:open': [open: boolean] }>()
/** The cafe as last read: a try without a clear answer reads it again, so the next one is accepted. */
const current = shallowRef(props.cafe)

const initial = toPlanForm(current.value.plan)
const state = reactive<PlanForm>({ ...initial })
const form = useTemplateRef('form')
useFormErrorRecheck(form)
const { updatePlan } = useCafeMutations()
const saving = ref(false)
const unsaved = useModalUnsavedChanges(state, { initial, paused: saving, close: () => emit('close', false) })

const body = computed(() => toPlanBody(state, current.value.plan.version))
/** A note alone changes nothing; a cafe without a plan row gets one from any save. */
const changes = computed(() => current.value.plan.version === 0 || !samePlan(body.value, current.value.plan))
const over = computed(() => overLimits(current.value, body.value))
// The server names what this plan would lock: the date counts too (a day long past means Free).
const preview = usePlanPreview(props.cafe.id, body)
const locks = computed(() => (preview.data.value ? locksCount(preview.data.value) : null))
/** Nobody saw what this smaller plan locks: it waits for Try again. */
const uncheckedSmaller = computed(() => Boolean(preview.error.value) && smallerPlan(body.value, current.value.plan))
const locksNote = computed(() => {
  if (preview.pending.value) return 'Checking what this locks…'
  if (preview.error.value) return `Could not check which branches and staff this locks.${uncheckedSmaller.value ? ' Try again before you save this smaller plan.' : ''}`
  return preview.data.value && locks.value
    ? `${locksNames(preview.data.value)} They stay locked until the plan has room again. Nothing is deleted.`
    : ''
})
const warning = computed(() => {
  if (locks.value) return `This plan locks ${locks.value}`
  return over.value.length ? `More than ${planName(state)} allows` : 'Not checked yet'
})
const renewUntil = computed(() => current.value.plan.renewUntil)

// The first paid plan of a cafe on Free starts with the suggested date.
watch(() => state.plan, (plan) => {
  if (plan !== 'free' && !state.paidUntil) state.paidUntil = renewUntil.value
})

async function onSubmit() {
  if (saving.value || uncheckedSmaller.value) return
  saving.value = true
  const result = await updatePlan.execute({ cafe: current.value, body: body.value })
  saving.value = false
  if (result.ok) {
    unsaved.markClean()
    emit('close', true)
    return
  }
  if (result.status === 'error') {
    current.value = latestAfter(result.error, current.value)
    form.value?.setErrors(Object.entries(result.error.fieldErrors ?? {})
      .flatMap(([name, messages]) => (messages[0] ? [{ name, message: messages[0] }] : [])))
  }
}
</script>

<template>
  <AppModal
    title="Change plan"
    :description="`${cafe.name} is on ${planText(current.plan)}.`"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <UForm
        id="plan-form"
        ref="form"
        :schema="planFormSchema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UFormField name="plan">
          <URadioGroup
            v-model="state.plan"
            :items="planChoices"
            legend="Plan"
            variant="card"
            :ui="{ fieldset: 'gap-2', item: 'p-3' }"
          />
        </UFormField>
        <UFormField
          v-if="state.plan !== 'free'"
          label="Paid until"
          name="paidUntil"
          help="The last paid day, in Phnom Penh. The plan goes on for 7 extra days after it."
          required
        >
          <DayInput
            v-model="state.paidUntil"
            label="Paid until"
            :disabled="saving"
          />
          <UButton
            v-if="state.paidUntil !== renewUntil"
            :label="`One more month: ${formatDay(renewUntil)}`"
            icon="i-lucide-calendar-plus"
            color="neutral"
            variant="soft"
            size="sm"
            class="mt-2"
            :disabled="saving"
            @click="state.paidUntil = renewUntil"
          />
        </UFormField>
        <UFormField
          v-if="state.plan === 'business'"
          label="Extra branches"
          name="extraBranches"
          :help="`${extraBranchPrice}. This plan comes to ${monthlyPrice(state.plan, state.extraBranches)}.`"
        >
          <QuantityStepper
            v-model="state.extraBranches"
            label="extra branches"
            :min="0"
            :max="MAX_EXTRA_BRANCHES"
            :disabled="saving"
          />
        </UFormField>
        <UFormField
          label="Note"
          name="note"
          hint="Optional"
          help="For the platform's history: never shown to the cafe."
        >
          <UInput
            v-model="state.note"
            :maxlength="PLAN_NOTE_MAX"
            placeholder="$2.99 by KHQR"
            class="w-full"
          />
        </UFormField>
        <UAlert
          v-if="over.length || locks || preview.error.value"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="warning"
          :description="[over.length && `The cafe has ${over.join(', ')}. One owner isn't counted as staff.`, locksNote].filter(Boolean).join(' ')"
          :actions="preview.error.value ? [{ label: 'Try again', color: 'neutral', variant: 'outline', loading: preview.pending.value, onClick: () => void preview.refresh() }] : undefined"
          data-testid="plan-over"
        />
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="outline"
          :disabled="saving"
          @click="unsaved.requestClose()"
        />
        <UButton
          type="submit"
          form="plan-form"
          label="Save plan"
          :loading="saving"
          :disabled="!changes || preview.pending.value || uncheckedSmaller"
        />
      </div>
    </template>
  </AppModal>
</template>
