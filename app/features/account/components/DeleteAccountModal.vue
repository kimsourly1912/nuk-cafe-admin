<script setup lang="ts">
/**
 * "Delete your account?" (D237): what goes (sign-in everywhere, name, email and phone in every
 * cafe), what stays (the cafes' past orders, without the name), then the password. Open via
 * `useOverlay().create(DeleteAccountModal)`; emits `close(true)` once deleted, `close()` otherwise.
 * An account that signs in with Google only never had a password: it's told to set one first, with
 * the way there (D317).
 * A refusal or a lost answer stays here (toasts are out of reach while it's open), the password kept for a retry.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import { deleteAccountSchema } from '#shared/contracts/account'
import type { DeleteAccountInput } from '#shared/contracts/account'
import { DELETION_UNCONFIRMED, useDeleteAccount } from '../composables/useCustomerAccount'
import { ACCOUNT_PATHS, accountLink } from '../utils/account'
import PasswordInput from './PasswordInput.vue'

defineProps<{ email: string, hasPassword: boolean }>()
const emit = defineEmits<{ 'close': [deleted?: boolean], 'update:open': [open: boolean] }>()

const route = useRoute()
const forgotLink = computed(() => accountLink(ACCOUNT_PATHS.forgotPassword, route.fullPath))
const schema = deleteAccountSchema
const state = reactive({ password: '' })
const saving = ref(false)
const { isCompact: fullscreen } = useLayoutContext()

const form = useTemplateRef('form')
useFormErrorRecheck(form)
useSubmitShortcut(() => form.value?.submit())

const { remove, checking } = useDeleteAccount(() => emit('close', true))
/** The last refusal, in the server's words, or that the answer never came. */
const lastError = ref<{ title: string, message: string }>()

async function onSubmit({ data }: FormSubmitEvent<DeleteAccountInput>) {
  lastError.value = undefined
  saving.value = true
  const result = await remove.execute(data)
  saving.value = false
  if (result.ok) {
    return
  }
  if (result.status === 'error') {
    const field = result.error.fieldErrors?.password?.[0]
    if (field) form.value?.setErrors([{ name: 'password', message: field }])
    else lastError.value = { title: result.error.code === DELETION_UNCONFIRMED ? 'We don\'t know if your account was deleted' : 'Not deleted', message: result.error.message }
  }
}
</script>

<template>
  <AppModal
    title="Delete your account?"
    description="This can't be undone."
    :fullscreen="fullscreen"
    :dismissible="!saving"
    :ui="{ footer: 'pb-[max(env(safe-area-inset-bottom),1rem)]' }"
    @update:open="(open: boolean) => { if (!open) emit('close') }"
  >
    <template #body>
      <UForm
        id="delete-account-form"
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
          v-if="lastError"
          role="alert"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="lastError.title"
          :description="lastError.message"
        />
        <UAlert
          v-if="checking"
          role="status"
          color="neutral"
          variant="subtle"
          icon="i-lucide-loader-circle"
          title="Checking if your account was deleted…"
          :ui="{ icon: 'animate-spin' }"
        />
        <ul class="list-disc space-y-1 ps-5 text-sm">
          <li>You're signed out on every device, and {{ email }} can't sign in any more.</li>
          <li>Your name, email and phone are removed in every cafe you've ordered from.</li>
          <li>Your stamps and free drinks are lost in every cafe.</li>
          <li class="text-muted">
            The cafes keep your past orders for their records, without your name.
          </li>
          <li class="text-muted">
            You can create a new account with this email later.
          </li>
        </ul>
        <UAlert
          v-if="!hasPassword"
          color="info"
          variant="subtle"
          icon="i-lucide-key-round"
          title="Set a password first"
          description="You sign in with Google, so this account has no password yet. Use Forgot password to set one, sign in with it, then delete your account."
        />
        <UFormField
          v-else
          label="Your password"
          name="password"
          required
        >
          <PasswordInput
            id="delete-account-password"
            v-model="state.password"
            autocomplete="current-password"
            autofocus
          />
        </UFormField>
      </UForm>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Keep my account"
          color="neutral"
          variant="outline"
          :disabled="saving"
          class="max-sm:flex-1 max-sm:justify-center"
          @click="emit('close')"
        />
        <UButton
          v-if="!hasPassword"
          label="Forgot password"
          :to="forgotLink"
          class="max-sm:flex-1 max-sm:justify-center"
          @click="emit('close')"
        />
        <UButton
          v-else
          type="submit"
          form="delete-account-form"
          label="Delete account"
          color="error"
          :loading="saving"
          class="max-sm:flex-1 max-sm:justify-center"
        />
      </div>
    </template>
  </AppModal>
</template>
