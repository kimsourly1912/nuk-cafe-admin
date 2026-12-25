<script setup lang="ts">
/**
 * Reject a cafe request (D288): why, for the platform team (never shown to the applicant), and an
 * optional message the applicant reads on Your cafes and in the email. Without one they read a
 * fixed text. When the request changed first (409), Reload takes the new version and keeps the reason.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { CafeRequestDetail } from '#shared/contracts/cafe-requests'
import { CAFE_REQUEST_MESSAGE_MAX, CAFE_REQUEST_REASON_MAX, rejectCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { useCafeRequestMutations, useLatestCafeRequest } from '../composables/useCafeRequests'
import { decisionLine } from '../schemas/request'

const props = defineProps<{ request: CafeRequestDetail }>()
const emit = defineEmits<{ 'close': [rejected: boolean], 'update:open': [open: boolean] }>()

const schema = v.pick(rejectCafeRequestSchema, ['reason', 'message'])
/** The request as last read: the rejection names its version (Reload updates it). */
const base = shallowRef(props.request)
const initial = { reason: '', message: '' }
const state = reactive(structuredClone(initial))
const form = useTemplateRef('form')
useFormErrorRecheck(form)
const { reject } = useCafeRequestMutations()
const saving = ref(false)
const unsaved = useModalUnsavedChanges(state, { initial, paused: saving, close: () => emit('close', false) })

/** Why the last try was refused, shown here: toasts are out of reach while the modal is open. */
const lastError = ref<string>()
/** Someone else changed the request first (409): Reject is refused until `reload()`. */
const conflict = ref(false)
/** The request no longer waits: there is nothing to reject. */
const decided = ref<string>()
const reloaded = ref(false)
const latest = useLatestCafeRequest(props.request.id)

async function reload() {
  lastError.value = undefined
  await latest.refresh()
  if (latest.error.value || !latest.data.value) {
    lastError.value = 'Couldn\'t load the latest version. Check the connection and try again.'
    return
  }
  conflict.value = false
  base.value = latest.data.value
  decided.value = decisionLine(base.value)
  reloaded.value = !decided.value
}

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  if (saving.value || conflict.value || decided.value) return
  lastError.value = undefined
  saving.value = true
  const result = await reject.execute({ request: base.value, body: { version: base.value.version, reason: data.reason, message: data.message } })
  saving.value = false
  if (!result.ok) {
    if (result.status !== 'error') return
    const { code, message } = result.error
    if (code === 'VERSION_CONFLICT') conflict.value = true
    else if (code === 'INVALID_STATE') decided.value = message
    else lastError.value = message
    return
  }
  unsaved.markClean()
  emit('close', true)
}
</script>

<template>
  <AppModal
    :title="`Reject ${base.cafeName}?`"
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
        <UAlert
          v-if="decided"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="This request isn't waiting any more"
          :description="decided"
        />
        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          title="Someone else changed this request"
          description="It wasn't rejected. Reload to see it as it is now: what you typed stays."
          :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: latest.pending.value, onClick: () => reload() }]"
        />
        <UAlert
          v-if="reloaded && !conflict && !decided"
          color="info"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          title="Loaded the latest version"
          :description="`It now asks for ${base.cafeName} at /c/${base.slug}, first branch ${base.branchName}.`"
        />
        <UAlert
          v-if="lastError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Not rejected"
          :description="lastError"
        />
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
          :disabled="conflict || Boolean(decided)"
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
