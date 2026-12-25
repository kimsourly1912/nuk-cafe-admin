<script setup lang="ts">
/**
 * Change a cafe's web address (D142). The old address keeps working: it redirects to the new one
 * (printed menus, bookmarks, links already sent), pages already open move there (D319), and no other
 * cafe can take it. An installed app keeps the address it was installed with. Printed table QR
 * codes don't change. The server refuses an address any other cafe has or had, on the field.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { TenantDetail } from '#shared/contracts/tenants'
import { changeTenantSlugSchema } from '#shared/contracts/tenants'
import { useCafeMutations } from '../composables/useCafes'
import { latestAfter } from '../utils/read-back'

const props = defineProps<{ cafe: TenantDetail }>()
const emit = defineEmits<{ close: [moved: boolean] }>()
/** The cafe as last read: a try without a clear answer reads it again, so the next one is accepted. */
const current = shallowRef(props.cafe)

const schema = v.pick(changeTenantSlugSchema, ['slug'])
const state = reactive({ slug: current.value.slug })
const origin = import.meta.client ? window.location.origin : ''
const form = useTemplateRef('form')
useFormErrorRecheck(form)
const { changeSlug } = useCafeMutations()
const saving = ref(false)

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  saving.value = true
  const result = await changeSlug.execute({ cafe: current.value, body: { version: current.value.version, slug: data.slug } })
  saving.value = false
  if (result.ok) {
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
    title="Change web address"
    :description="`${cafe.name} is at /c/${current.slug}.`"
  >
    <template #body>
      <UForm
        id="address-form"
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
          label="New address"
          name="slug"
          :help="`${origin}/c/${state.slug || '…'}`"
          required
        >
          <UInput
            v-model="state.slug"
            autocapitalize="none"
            spellcheck="false"
            autofocus
            class="w-full"
          >
            <template #leading>
              <span class="text-sm text-muted">/c/</span>
            </template>
          </UInput>
        </UFormField>
        <p class="text-sm text-muted">
          /c/{{ current.slug }} keeps working and sends people to the new address. Pages already open move there by themselves, or say so first while something is being typed. Printed table QR codes don't change.
        </p>
        <p class="text-sm text-muted">
          An installed counter or admin app still opens, but shows the browser's address bar. Install it again from the new address to remove the bar.
        </p>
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
          form="address-form"
          label="Change address"
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
