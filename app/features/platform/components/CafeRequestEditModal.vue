<script setup lang="ts">
/**
 * Correct a pending cafe request before approving it (D288): the cafe's name, its web address, its
 * first branch and time zone. Saved at the request's version (409 when another super admin changed
 * or decided it first). The applicant's phone and note are theirs and stay as sent.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { CafeRequestDetail } from '#shared/contracts/cafe-requests'
import { updateCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { useCafeRequestMutations } from '../composables/useCafeRequests'

const props = defineProps<{ request: CafeRequestDetail }>()
const emit = defineEmits<{ 'close': [saved: boolean], 'update:open': [open: boolean] }>()

const schema = v.omit(updateCafeRequestSchema, ['version'])
const initial = { cafeName: props.request.cafeName, slug: props.request.slug, branchName: props.request.branchName, timezone: props.request.timezone }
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

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  if (saving.value) return
  saving.value = true
  const result = await update.execute({ request: props.request, body: { version: props.request.version, ...data } })
  saving.value = false
  if (!result.ok) {
    if (result.status === 'error') {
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
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
