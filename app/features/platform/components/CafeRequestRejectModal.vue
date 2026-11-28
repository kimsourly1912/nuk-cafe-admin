<script setup lang="ts">
/**
 * Reject a cafe request (D288): why, for the platform team (never shown to the applicant), and an
 * optional message the applicant reads on Your cafes and in the email. Without one they read a
 * fixed text.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { CafeRequestDetail } from '#shared/contracts/cafe-requests'
import { CAFE_REQUEST_MESSAGE_MAX, CAFE_REQUEST_REASON_MAX, rejectCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { useCafeRequestMutations } from '../composables/useCafeRequests'

const props = defineProps<{ request: CafeRequestDetail }>()
const emit = defineEmits<{ 'close': [rejected: boolean], 'update:open': [open: boolean] }>()

const schema = v.pick(rejectCafeRequestSchema, ['reason', 'message'])
const initial = { reason: '', message: '' }
const state = reactive(structuredClone(initial))
const form = useTemplateRef('form')
useFormErrorRecheck(form)
const { reject } = useCafeRequestMutations()
const saving = ref(false)
const unsaved = useModalUnsavedChanges(state, { initial, paused: saving, close: () => emit('close', false) })

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  if (saving.value) return
  saving.value = true
  const result = await reject.execute({ request: props.request, body: { version: props.request.version, reason: data.reason, message: data.message } })
  saving.value = false
  if (!result.ok) return
  unsaved.markClean()
  emit('close', true)
}
</script>

<template>
  <AppModal
    :title="`Reject ${request.cafeName}?`"
    description="The applicant is emailed. They can ask again afterwards."
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <UForm
        id="reject-request-form"
        ref="form"
        :schema="schema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UFormField
          label="Reason"
          name="reason"
          help="For the platform team: the applicant never sees it."
          required
        >
          <UTextarea
            v-model="state.reason"
            :maxlength="CAFE_REQUEST_REASON_MAX"
            :rows="2"
            autoresize
            autofocus
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Message to the applicant"
          name="message"
          hint="Optional"
          help="Shown on their Your cafes page and in the email. Without one, they read that it wasn't approved and may ask again."
        >
          <UTextarea
            v-model="state.message"
            :maxlength="CAFE_REQUEST_MESSAGE_MAX"
            :rows="3"
            autoresize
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
          @click="unsaved.requestClose()"
        />
        <UButton
          type="submit"
          form="reject-request-form"
          label="Reject request"
          color="error"
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
