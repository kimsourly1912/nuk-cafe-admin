<script setup lang="ts">
/**
 * Forgot password (step 5.2, D97): the email, then "Check your email". The answer is the same
 * whether or not the email has an account (the server never says), and "Send again" waits 60 s.
 * Also for the admin's and the counter's sign-in, which it goes back to.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import type { ForgotPasswordForm } from '../schemas/account-form'
import { forgotPasswordSchema } from '../schemas/account-form'
import { useAccountActions, useResendCooldown } from '../composables/useCustomerAccount'
import { useAccountForm } from '../composables/useAccountForm'
import { ACCOUNT_ASIDES, passwordSignInLink } from '../utils/account'
import AccountFrame from './AccountFrame.vue'
import FormErrorAlert from './FormErrorAlert.vue'
import verifyPicture from '~/assets/illustrations/nuk-cafe-verify-email.svg?no-inline'

const state = reactive({ email: '' })
const route = useRoute()
const signInLink = computed(() => passwordSignInLink(route.query.redirect))
/** The address the link went to; set once sent. */
const sentTo = ref<string>()
const { saving, formError, submit, resetSubmission } = useAccountForm({ formId: 'forgot-form', fields: ['email'] }, state)
const { requestPasswordReset } = useAccountActions()
const assertActive = useAuthCompletion()
const { waiting, start: startCooldown, waitLabel } = useResendCooldown('reset')

async function send({ email }: ForgotPasswordForm) {
  if (saving.value) return
  const sent = await submit(async () => {
    await requestPasswordReset({ email }, route.query.redirect)
    assertActive()
  })
  if (!sent) return
  sentTo.value = email
  startCooldown()
}
const onSubmit = (event: FormSubmitEvent<ForgotPasswordForm>) => send(event.data)
const sendAgain = () => send({ email: sentTo.value! })
watch(useSessionIdentity().generation, () => {
  sentTo.value = undefined
})

function useAnotherEmail() {
  resetSubmission()
  sentTo.value = undefined
  state.email = ''
}
</script>

<template>
  <AccountFrame
    v-if="!sentTo"
    title="Forgot your password?"
    description="Enter your account's email and we'll send you a link."
    :back="{ label: 'Back to sign in', to: signInLink }"
    :aside="ACCOUNT_ASIDES.forgotPassword"
  >
    <UForm
      id="forgot-form"
      ref="form"
      :schema="forgotPasswordSchema"
      :state="state"
      :validate-on="['input', 'change']"
      class="space-y-4"
      @submit="onSubmit"
      @error="focusFirstInvalid"
    >
      <FormErrorAlert :message="formError" />
      <UFormField
        label="Email"
        name="email"
        required
      >
        <UInput
          v-model="state.email"
          type="email"
          autocomplete="email"
          icon="i-lucide-mail"
          class="w-full"
        />
      </UFormField>
    </UForm>
    <template #footer>
      <UButton
        type="submit"
        form="forgot-form"
        label="Send reset link"
        block
        :loading="saving"
      />
    </template>
  </AccountFrame>

  <AccountFrame
    v-else
    title="Check your email"
    :illustration="verifyPicture"
    :back="{ label: 'Back to sign in', to: signInLink }"
    :aside="ACCOUNT_ASIDES.forgotPassword"
  >
    <template #description>
      <p class="mt-1 text-sm text-muted">
        If an account exists for <span class="font-medium break-all text-highlighted">{{ sentTo }}</span>, we've sent a link. It works once, for 1 hour.
      </p>
    </template>
    <div class="space-y-4 text-center">
      <p class="text-sm text-muted">
        It can take a minute to arrive; check your spam folder too.
      </p>
      <FormErrorAlert :message="formError" />
    </div>
    <template #footer>
      <UButton
        :label="waitLabel('Send again')"
        color="neutral"
        variant="outline"
        block
        :loading="saving"
        :disabled="waiting"
        @click="sendAgain"
      />
      <UButton
        label="Use another email"
        color="neutral"
        variant="ghost"
        block
        @click="useAnotherEmail"
      />
    </template>
  </AccountFrame>
</template>
