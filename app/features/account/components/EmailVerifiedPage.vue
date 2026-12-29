<script setup lang="ts">
/**
 * Where the verification link lands (step 5.2, D97). Better Auth has verified the email, or sent
 * `?error=` (the link expired, was already replaced, or isn't ours: the page says "doesn't work
 * anymore" for all of them). A new link comes from here when signed in, else after signing in.
 *
 * A link opened in a browser that isn't signed in to its account arrives with `?token=` instead
 * (D316): nothing is confirmed yet. The page asks for a sign-in, comes back here and confirms.
 */
import { useAccountActions, useAccountSession, useResendCooldown } from '../composables/useCustomerAccount'
import { useAccountForm } from '../composables/useAccountForm'
import { ACCOUNT_PATHS, accountBackLabel, accountLink, isDeadLink, needsOwnSignIn } from '../utils/account'
import { useAccountHome } from '../composables/useAccountHome'
import AccountFrame from './AccountFrame.vue'
import FormErrorAlert from './FormErrorAlert.vue'
import { REQUEST_CAFE_PATH } from '~/utils/account-cafes'
import verifiedPicture from '~/assets/illustrations/nuk-cafe-email-verified.svg?no-inline'

const route = useRoute()
const home = useAccountHome()
const cafeRequest = computed(() => route.query.redirect === REQUEST_CAFE_PATH)
const failed = computed(() => typeof route.query.error === 'string')

/** Still to confirm, with this token. */
const token = computed(() => (typeof route.query.token === 'string' ? route.query.token : undefined))

const { account, known, error: sessionError, refresh } = useAccountSession({ fresh: true })
const nuxtApp = useNuxtApp()
let announced = false
// Verification may have changed this browser's cookie on the server, outside the auth transport.
watch([known, token], ([ready]) => {
  if (ready && !failed.value && !token.value && account.value && !announced) {
    announced = true
    void nuxtApp.callHook('app:auth-changed', 'login')
  }
})
const verifyReturn = computed(() => {
  const link = accountLink(ACCOUNT_PATHS.verifyEmail, route.query.redirect)
  return typeof link === 'string' ? link : `${link.path}?${new URLSearchParams(link.query)}`
})
const { resendVerification, confirmEmail, signOut } = useAccountActions()
const assertActive = useAuthCompletion()
const { waiting, start: startCooldown, waitLabel } = useResendCooldown('verify')
const { saving, formError, submit } = useAccountForm()
const sent = ref(false)
/** The link is for another account than the one signed in here. */
const otherAccount = ref(false)
const confirmError = shallowRef<ApiError>()
const { generation } = useSessionIdentity()
watch(generation, () => {
  sent.value = false
  otherAccount.value = false
  confirmError.value = undefined
})

/** Drops the token from the address: confirmed, or `error` when the link doesn't work. */
function finish(error?: string) {
  const { token: _token, ...query } = route.query
  return navigateTo({ path: route.path, query: { ...query, ...(error ? { error } : {}) } }, { replace: true })
}

let confirming = false
async function confirm() {
  if (!token.value || confirming) return
  confirming = true
  confirmError.value = undefined
  try {
    await confirmEmail(token.value)
    await refresh()
    await finish()
  }
  catch (error) {
    const failure = ApiError.from(error)
    if (failure.kind === 'aborted') return
    if (needsOwnSignIn(failure)) otherAccount.value = true
    else if (isDeadLink(failure)) await finish(failure.code)
    else confirmError.value = failure
  }
  finally {
    confirming = false
  }
}
watch([known, account, token], () => {
  if (known.value && account.value && token.value && !otherAccount.value && !confirmError.value) void confirm()
}, { immediate: true })

const leaving = ref(false)
async function useOtherAccount() {
  leaving.value = true
  try {
    if (await signOut()) await navigateTo(accountLink(ACCOUNT_PATHS.signIn, route.fullPath))
  }
  finally {
    leaving.value = false
  }
}

async function sendNewLink() {
  const email = account.value?.email
  if (!email) return
  await submit(async () => {
    await resendVerification(email, route.query.redirect)
    assertActive()
    sent.value = true
    startCooldown()
  })
}
</script>

<template>
  <TaskFrameSkeleton
    v-if="!known && !sessionError"
    :fields="0"
    message
  />
  <SessionCheckError
    v-else-if="sessionError && !known"
    :error="sessionError"
    @retry="refresh()"
  />
  <AccountFrame
    v-else-if="token && !account"
    title="Sign in to confirm your email"
    description="Sign in with this email's password and we'll confirm it."
    icon="i-lucide-mail"
    :back="{ label: accountBackLabel(home), to: home }"
  >
    <p class="text-sm text-muted">
      Didn't create this account? Reset its password: that confirms your email and signs everyone else out.
    </p>
    <template #footer>
      <UButton
        :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
        label="Sign in"
        block
      />
      <UButton
        :to="accountLink(ACCOUNT_PATHS.forgotPassword, route.query.redirect)"
        label="Reset the password"
        color="neutral"
        variant="outline"
        block
      />
    </template>
  </AccountFrame>
  <AccountFrame
    v-else-if="token && otherAccount"
    title="This link is for another account"
    :description="`You're signed in as ${account?.email}. Sign in with the email that got the link.`"
    icon="i-lucide-mail"
    :back="{ label: accountBackLabel(home), to: home }"
  >
    <template #footer>
      <UButton
        label="Sign out and use the other account"
        block
        :loading="leaving"
        @click="useOtherAccount"
      />
    </template>
  </AccountFrame>
  <AccountFrame
    v-else-if="token && confirmError"
    title="Your email isn't confirmed yet"
    icon="i-lucide-mail"
    :back="{ label: accountBackLabel(home), to: home }"
  >
    <ApiErrorAlert
      :error="confirmError"
      title="Could not confirm your email"
      @retry="confirm()"
    />
  </AccountFrame>
  <TaskFrameSkeleton
    v-else-if="token"
    :fields="0"
    message
  />
  <AccountFrame
    v-else-if="!failed || account?.emailVerified"
    title="Email verified"
    :description="cafeRequest ? 'Continue to the form to send your cafe details.' : account ? `You're signed in as ${account.name}.` : 'You can order as soon as the cafe is open.'"
    :illustration="verifiedPicture"
  >
    <template #footer>
      <UButton
        :to="cafeRequest ? REQUEST_CAFE_PATH : home"
        :label="cafeRequest ? 'Continue to cafe request' : accountBackLabel(home)"
        block
      />
    </template>
  </AccountFrame>

  <AccountFrame
    v-else
    title="This link doesn't work anymore"
    description="Verification links work for 24 hours, and only the newest one works."
    icon="i-lucide-link-2-off"
    icon-color="warning"
    :back="{ label: accountBackLabel(home), to: home }"
  >
    <div
      v-if="sent || formError"
      class="space-y-4"
    >
      <FormErrorAlert :message="formError" />
      <UAlert
        v-if="sent && !formError"
        color="success"
        variant="subtle"
        icon="i-lucide-circle-check"
        :title="`We sent a new link to ${account?.email}.`"
        role="status"
      />
    </div>
    <template #footer>
      <UButton
        v-if="known && account"
        :label="waitLabel('Send a new link')"
        block
        :loading="saving"
        :disabled="waiting"
        @click="sendNewLink"
      />
      <UButton
        v-else
        :to="accountLink(ACCOUNT_PATHS.signIn, verifyReturn)"
        label="Sign in to get a new link"
        block
        :loading="!known"
      />
    </template>
  </AccountFrame>
</template>
