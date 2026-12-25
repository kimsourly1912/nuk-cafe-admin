<script setup lang="ts">
/**
 * Pause a cafe (D142): why, for the platform team (customers only see that ordering is paused). The
 * cafe takes no new orders and nothing in it can be changed until it's resumed, but its staff finish
 * the orders it already has (D320); nothing is deleted.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { TenantDetail } from '#shared/contracts/tenants'
import { suspendTenantSchema, SUSPEND_REASON_MAX } from '#shared/contracts/tenants'
import { useCafeMutations } from '../composables/useCafes'
import { latestAfter } from '../utils/read-back'

const props = defineProps<{ cafe: TenantDetail }>()
const emit = defineEmits<{ close: [paused: boolean] }>()
/** The cafe as last read: a try without a clear answer reads it again, so the next one is accepted. */
const current = shallowRef(props.cafe)

const schema = v.pick(suspendTenantSchema, ['reason'])
const state = reactive({ reason: '' })
const form = useTemplateRef('form')
useFormErrorRecheck(form)
const { suspend } = useCafeMutations()
const saving = ref(false)

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  saving.value = true
  const result = await suspend.execute({ cafe: current.value, body: { version: current.value.version, reason: data.reason } })
  saving.value = false
  if (result.ok) emit('close', true)
  else if (result.status === 'error') current.value = latestAfter(result.error, current.value)
}
</script>

<template>
  <AppModal
    :title="`Pause ${cafe.name}?`"
    description="It takes no new orders and its staff can't change anything until you resume it. They can still finish the orders it already has at the counter, and owners can still refund. Nothing is deleted."
  >
    <template #body>
      <UForm
        id="suspend-form"
        ref="form"
        :schema="schema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UFormField
          label="Reason"
          name="reason"
          help="For the platform team: customers only see that ordering is paused."
          required
        >
          <UTextarea
            v-model="state.reason"
            :maxlength="SUSPEND_REASON_MAX"
            :rows="3"
            autoresize
            autofocus
            class="w-full"
          />
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="outline"
          :disabled="saving"
          @click="emit('close', false)"
        />
        <UButton
          type="submit"
          form="suspend-form"
          label="Pause cafe"
          color="error"
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
