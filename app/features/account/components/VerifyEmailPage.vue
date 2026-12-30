<script setup lang="ts">
/**
 * "Check your email" (step 5.2, D97), after creating an account or from the unverified banner:
 * where the link went, how long it works, and "Resend email" with a 60 s wait between sends.
 * Already verified says so; signed out offers sign-in (the page is about the signed-in account).
 */
import { useAccountActions, useAccountSession, useResendCooldown } from '../composables/useCustomerAccount'
import { useAccountForm } from '../composables/useAccountForm'
import { ACCOUNT_ASIDES, ACCOUNT_PATHS, accountBackLabel, accountLink, accountRedirectTarget } from '../utils/account'
import { useAccountHome } from '../composables/useAccountHome'
import AccountFrame from './AccountFrame.vue'
import AccountAside from './AccountAside.vue'
import FormErrorAlert from './FormErrorAlert.vue'
import { REQUEST_CAFE_PATH } from '~/utils/account-cafes'
import verifiedPicture from '~/assets/illustrations/nuk-cafe-email-verified.svg?no-inline'
import verifyPicture from '~/assets/illustrations/nuk-cafe-verify-email.svg?no-inline'

const route = useRoute()
const home = useAccountHome()
const target = computed(() => accountRedirectTarget(route.query.redirect, home.value))
const cafeRequest = computed(() => target.value === REQUEST_CAFE_PATH)
const aside = computed(() => cafeRequest.value
  ? { title: 'Verify your email', text: 'Follow the link we sent to continue to your cafe request.' }
  : ACCOUNT_ASIDES.signUp)
const continueLabel = computed(() => cafeRequest.value ? 'Continue to cafe request' : accountBackLabel(target.value))

const { account, known, error: sessionError, refresh } = useAccountSession()
const verifyReturn = computed(() => {
  const link = accountLink(ACCOUNT_PATHS.verifyEmail, route.query.redirect)
  return typeof link === 'string' ? link : `${link.path}?${new URLSearchParams(link.query)}`
})
const { resendVerification } = useAccountActions()
const assertActive = useAuthCompletion()
const { waiting, start: startCooldown, waitLabel } = useResendCooldown('verify')
const { saving, formError, submit } = useAccountForm()
const sentAgain = ref(false)
watch(useSessionIdentity().generation, () => {
  sentAgain.value = false
})

async function resend() {
  const email = account.value?.email
  if (!email) return
  sentAgain.value = false
  await submit(async () => {
    await resendVerification(email, route.query.redirect)
    assertActive()
    sentAgain.value = true
    startCooldown()
  })
}
</script>

<template>
  <TaskFrameSkeleton
    v-if="!known && !sessionError"
    :fields="0"
    :actions="2"
    message
  >
    <template #aside>
      <AccountAside v-bind="aside" />
    </template>
  </TaskFrameSkeleton>
  <SessionCheckError
    v-else-if="sessionError && !known"
    :error="sessionError"
    @retry="refresh()"
  >
    <template #aside>
      <AccountAside v-bind="aside" />
    </template>
  </SessionCheckError>

  <AccountFrame
    v-else-if="!account"
    title="Sign in to verify your email"
    description="Sign in to the account you created, then we can send a new link."
    icon="i-lucide-mail"
    :back="{ label: accountBackLabel(home), to: home }"
    :aside="aside"
  >
    <template #footer>
      <UButton
        :to="accountLink(ACCOUNT_PATHS.signIn, verifyReturn)"
        label="Sign in"
        block
      />
    </template>
  </AccountFrame>

  <AccountFrame
    v-else-if="account.emailVerified"
    title="Your email is verified"
    :description="`You're signed in as ${account.name}.`"
    :illustration="verifiedPicture"
    :aside="aside"
  >
    <template #footer>
      <UButton
        :to="target"
        :label="continueLabel"
        block
      />
    </template>
  </AccountFrame>

  <AccountFrame
    v-else
    title="Check your email"
    :illustration="verifyPicture"
    :back="{ label: continueLabel, to: target }"
    :aside="aside"
  >
    <template #description>
      <p class="mt-1 text-highlighted">
        We sent a link to <span class="font-medium break-all">{{ account.email }}</span>
      </p>
    </template>
    <div class="space-y-4 text-center">
      <p class="text-sm text-muted">
        Open it to verify your email. It works for 24 hours. It can take a minute to arrive; check your spam folder too.
      </p>
      <div class="space-y-4 text-left">
        <FormErrorAlert :message="formError" />
        <UAlert
          v-if="sentAgain && !formError"
          color="success"
          variant="subtle"
          icon="i-lucide-circle-check"
          title="New link sent"
          description="A fresh link is on its way to your inbox."
          role="status"
        />
      </div>
    </div>
    <template #footer>
      <UButton
        :label="waitLabel('Resend email')"
        color="neutral"
        variant="outline"
        block
        :loading="saving"
        :disabled="waiting"
        @click="resend"
      />
      <UButton
        :to="target"
        :label="continueLabel"
        block
      />
    </template>
  </AccountFrame>
</template>
