<script setup lang="ts">
/**
 * Correct a pending cafe request before approving it (D288): the cafe's name, its web address, its
 * first branch and time zone. Saved at the request's version (409 when another super admin changed
 * or decided it first): Reload takes their version with this input on top (D153), and says so when
 * the request no longer waits. The applicant's phone and note are theirs and stay as sent.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { CafeRequestDetail } from '#shared/contracts/cafe-requests'
import { updateCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { useCafeRequestMutations, useLatestCafeRequest } from '../composables/useCafeRequests'
import { decisionLine, REQUEST_FORM_PARTS, requestForm } from '../schemas/request'

const props = defineProps<{ request: CafeRequestDetail }>()
const emit = defineEmits<{ 'close': [saved: boolean], 'update:open': [open: boolean] }>()

const schema = v.omit(updateCafeRequestSchema, ['version'])
/** The request as last read: a save names its version (Reload updates it). */
const base = shallowRef(props.request)
const initial = requestForm(props.request)
const state = reactive(structuredClone(initial))
const form = useTemplateRef('form')
useFormErrorRecheck(form)
const searchInput = useSelectSearch({ placeholder: 'Search time zones…' })
const zones = timezoneOptions(state.timezone)
// The request's own address is "taken" by nobody until it's approved, so the check means the same here.
const address = useSlugAvailability(() => state.slug, { key: 'platform:slug-availability', check: (slug, request) => apiClient.platform.tenants.slugAvailability({ slug }, request) })

const { update } = useCafeRequestMutations()
const saving = ref(false)
const unsaved = useModalUnsavedChanges(state, { initial, paused: saving, close: () => emit('close', false) })

/** Why the last save was refused, shown here: toasts are out of reach while the modal is open. */
const lastError = ref<string>()
/** Someone else saved first (409): Save is refused until `reload()`. */
const conflict = ref(false)
/** The request no longer waits: nothing here can be saved. */
const decided = ref<string>()
/** After Reload: the parts both changed, where this input was kept. */
const overlap = ref<string[]>()
const latest = useLatestCafeRequest(props.request.id)

async function reload() {
  lastError.value = undefined
  await latest.refresh()
  const current = latest.data.value
  if (latest.error.value || !current) {
    lastError.value = 'Couldn\'t load the latest version. Check the connection and try again.'
    return
  }
  conflict.value = false
  decided.value = decisionLine(current)
  if (decided.value) return
  const theirs = requestForm(current)
  const result = mergeFormChanges({ base: requestForm(base.value), mine: { ...state }, theirs, parts: REQUEST_FORM_PARTS })
  base.value = current
  unsaved.markClean(theirs)
  Object.assign(state, result.merged)
  overlap.value = result.overlap
}

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  if (saving.value || conflict.value || decided.value) return
  lastError.value = undefined
  overlap.value = undefined
  saving.value = true
  const result = await update.execute({ request: base.value, body: { version: base.value.version, ...data } })
  saving.value = false
  if (!result.ok) {
    if (result.status === 'error') {
      const { code, message } = result.error
      if (code === 'VERSION_CONFLICT') conflict.value = true
      else if (code === 'INVALID_STATE') decided.value = message
      else lastError.value = message
      form.value?.setErrors(Object.entries(result.error.fieldErrors ?? {})
        .flatMap(([name, messages]) => (messages[0] ? [{ name, message: messages[0] }] : [])))
    }
    return
  }
  unsaved.markClean()
  emit('close', true)
}
</script>

<template>
  <AppModal
    title="Edit request"
    description="Correct the cafe's details before approving it."
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <UForm
        id="edit-request-form"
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
          :description="`${decided} Your changes can't be saved.`"
        />
        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          title="Someone else changed this request"
          description="Nothing was saved. Reload to get their changes: what you typed stays in the form."
          :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: latest.pending.value, onClick: () => reload() }]"
        />
        <UAlert
          v-if="overlap"
          :color="overlap.length ? 'warning' : 'info'"
          variant="subtle"
          icon="i-lucide-git-merge"
          title="Loaded the latest version"
          :description="overlap.length ? `You both changed the ${previewList(overlap.map(part => part.toLowerCase()), overlap.length)}: yours are kept. Check them, then save.` : 'Their changes are in the form, with yours kept. Save to keep both.'"
        />
        <UAlert
          v-if="lastError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Not saved"
          :description="lastError"
        />
        <UFormField
          label="Cafe name"
          name="cafeName"
          required
        >
          <UInput
            v-model="state.cafeName"
            class="w-full"
            autofocus
          />
        </UFormField>
        <UFormField
          label="Web address"
          name="slug"
          required
        >
          <UInput
            v-model="state.slug"
            class="w-full"
            autocapitalize="none"
            spellcheck="false"
          >
            <template #leading>
              <span class="text-sm text-muted">/c/</span>
            </template>
          </UInput>
          <SlugCheckStatus :check="address" />
        </UFormField>
        <UFormField
          label="First branch"
          name="branchName"
          required
        >
          <UInput
            v-model="state.branchName"
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Time zone"
          name="timezone"
          required
        >
          <USelectMenu
            v-model="state.timezone"
            :items="zones"
            value-key="value"
            :search-input="searchInput"
            :by="sameTimezone"
            virtualize
            role="combobox"
            aria-label="Time zone"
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
          form="edit-request-form"
          label="Save"
          :disabled="conflict || Boolean(decided)"
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
