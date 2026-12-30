<script setup lang="ts">
/**
 * Request a cafe (`/cafes/request`, D288): a signed-in account with a verified email asks the
 * platform team for a cafe: its name and web address, its first branch, a phone to call back on and
 * an optional note. The team approves (the cafe appears under Your cafes, with this account as its
 * owner) or rejects; an email says which. One request at a time. Signed out, it sends the person to
 * sign in and back; an unverified email, a platform team account or a request already waiting get
 * a short explanation instead of the form. A task-flow page (page-patterns §5).
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import type { CreateCafeRequestInput } from '#shared/contracts/cafe-requests'
import { slugFromName } from '#shared/contracts/tenants'
import { ACCOUNT_PATHS, accountLink, useAccountSession, useResendVerification } from '~/features/account'
import { REQUEST_CAFE_PATH } from '~/utils/account-cafes'
import { usePlatformTeam } from '../composables/useAccountCafes'
import { useCafeRequestMutations, useRequestSlugAvailability } from '../composables/useCafeRequests'
import { canRequest, emptyRequestForm, requestFormSchema, toRequestBody } from '../schemas/request-form'
import type { CafeRequestForm } from '../schemas/request-form'

const { data: requests, error: requestsError, loading: requestsLoading, refresh: refreshRequests } = useMyCafeRequests()
const { data: platformTeam, known: teamKnown, error: teamError, refresh: refreshTeam } = usePlatformTeam()
const { account, known, error: accountError, refresh: refreshAccount } = useAccountSession()
const { resend, sending: resending, label: resendLabel, waiting: resendWaiting } = useResendVerification(account)
const decidingError = computed(() => requestsError.value ?? accountError.value ?? teamError.value)
const retry = () => Promise.all([refreshRequests(), refreshTeam(), refreshAccount()])
const signedOut = computed(() => requestsError.value?.kind === 'unauthorized' || (known.value && !account.value))
watch(signedOut, (out) => {
  if (out) void navigateTo(accountLink(ACCOUNT_PATHS.signIn, REQUEST_CAFE_PATH), { replace: true })
}, { immediate: true })
const loading = computed(() => signedOut.value || (!decidingError.value && (requestsLoading.value || !known.value || !teamKnown.value)))

/** Why the form isn't offered, when it isn't. */
const blocked = computed<'team' | 'unverified' | 'waiting' | undefined>(() => {
  if (platformTeam.value) return 'team'
  if (account.value && !account.value.emailVerified) return 'unverified'
  if (!canRequest(requests.value)) return 'waiting'
  return undefined
})

const { isCompact } = useLayoutContext()
const searchInput = useSelectSearch({ placeholder: 'Search time zones…' })
const initial = emptyRequestForm()
const state = reactive<CafeRequestForm>(structuredClone(initial))

// The address follows the name until someone types their own.
const slugEdited = ref(false)
watch(() => state.cafeName, (name) => {
  if (!slugEdited.value) state.slug = slugFromName(name)
})
const address = useRequestSlugAvailability(() => state.slug)
const zones = timezoneOptions(state.timezone)

const saving = ref(false)
const unsaved = useUnsavedChanges(state, { initial, paused: saving })
const form = useTemplateRef('form')
useFormErrorRecheck(form)

const { create } = useCafeRequestMutations()
/** One key until the request is sent: trying again after a lost answer finds the one already sent. */
const attempt = newCreateAttempt<CreateCafeRequestInput>()
const uncertain = ref(false)

async function onSubmit({ data }: FormSubmitEvent<CafeRequestForm>) {
  if (saving.value) return
  // Its own unanswered try may be approved by now: the server knows which request it was.
  if (address.value === 'taken' && !attempt.unanswered.length) {
    form.value?.setErrors([{ name: 'slug', message: 'Already used by a cafe, now or before' }])
    return
  }
  saving.value = true
  const body = toRequestBody(data)
  const result = await create.execute({ body, ...attempt })
  saving.value = false
  if (!result.ok) {
    if (result.status === 'error' && !isSilentError(result.error)) {
      uncertain.value = result.error.retryable
      if (uncertain.value) attempt.unanswered.push(body)
      form.value?.setErrors(Object.entries(result.error.fieldErrors ?? {})
        .flatMap(([name, messages]) => (messages[0] ? [{ name, message: messages[0] }] : [])))
    }
    return
  }
  unsaved.markClean()
  await navigateTo(CAFES_PATH)
}
</script>

<template>
  <TaskFrame wide>
    <template #header>
      <div class="flex items-start justify-between gap-2">
        <div>
          <h1 class="text-xl font-semibold text-highlighted">
            Request a cafe
          </h1>
          <p class="mt-1 text-sm text-muted">
            Send your cafe details for review. We’ll email you when there’s a decision.
          </p>
        </div>
        <UColorModeButton data-color-mode />
      </div>
    </template>

    <ListSkeleton
      v-if="loading"
      label="Loading the request form…"
      variant="row"
      :count="3"
    />
    <ApiErrorAlert
      v-else-if="decidingError"
      :error="decidingError"
      title="Could not open the request form"
      @retry="retry()"
    />
    <UAlert
      v-else-if="blocked === 'team'"
      color="neutral"
      variant="subtle"
      icon="i-lucide-layers"
      title="This is a platform team account"
      description="Platform team accounts create cafes in the platform console, with New cafe."
    />
    <UAlert
      v-else-if="blocked === 'unverified'"
      color="warning"
      variant="subtle"
      icon="i-lucide-mail-warning"
      title="Confirm your email first"
      :description="`Open the link we sent to ${account?.email} and choose Continue to cafe request. Check your spam folder if you can’t find it.`"
      :actions="[{
        label: resendLabel,
        color: 'neutral',
        variant: 'outline',
        loading: resending,
        disabled: resendWaiting,
        onClick: resend,
      }]"
    />
    <UAlert
      v-else-if="blocked === 'waiting'"
      color="neutral"
      variant="subtle"
      icon="i-lucide-hourglass"
      title="You already have a request waiting"
      description="Only one request can be reviewed at a time. Open your request to check its status or withdraw it."
    />
    <UForm
      v-else
      id="cafe-request-form"
      ref="form"
      :schema="requestFormSchema"
      :state="state"
      :validate-on="['input', 'change']"
      :disabled="saving"
      class="space-y-6"
      @submit="onSubmit"
      @error="focusFirstInvalid"
    >
      <UAlert
        v-if="uncertain"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="No answer from the server"
        description="The request may have been sent. Press Send request again to find out: it won't be sent twice."
      />
      <section
        aria-labelledby="cafe-request-cafe"
        class="space-y-4"
      >
        <h2
          id="cafe-request-cafe"
          class="font-semibold text-highlighted"
        >
          Your cafe
        </h2>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField
            label="Cafe name"
            name="cafeName"
            required
          >
            <!-- Not on a phone: the keyboard would open over the page and hide the actions. -->
            <UInput
              v-model="state.cafeName"
              class="w-full"
              :autofocus="!isCompact"
            />
          </UFormField>
          <UFormField
            label="Web address"
            name="slug"
            help="This is the link customers will use. Edit the suggestion with lowercase letters, numbers and dashes."
            required
          >
            <UInput
              v-model="state.slug"
              class="w-full"
              autocapitalize="none"
              spellcheck="false"
              @input="slugEdited = true"
            >
              <template #leading>
                <span class="text-sm text-muted">/c/</span>
              </template>
            </UInput>
            <SlugCheckStatus :check="address" />
          </UFormField>
          <UFormField
            label="First branch name"
            name="branchName"
            help="Use Main branch if you have one location."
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
            help="Opening hours follow this time zone."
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
        </div>
      </section>

      <section
        aria-labelledby="cafe-request-contact"
        class="space-y-4"
      >
        <h2
          id="cafe-request-contact"
          class="font-semibold text-highlighted"
        >
          How to reach you
        </h2>
        <UFormField
          label="Phone"
          name="contactPhone"
          help="The platform team may call you about the request."
          required
        >
          <PhoneInput
            v-model="state.contactPhone"
            v-model:country="state.contactPhoneCountry"
          />
        </UFormField>
        <UFormField
          label="Note for the review team"
          name="note"
          hint="Optional"
          help="Add anything that may help us review your request, such as your cafe’s location."
        >
          <UTextarea
            v-model="state.note"
            :rows="3"
            autoresize
            class="w-full"
          />
        </UFormField>
      </section>
    </UForm>

    <template
      v-if="!loading"
      #footer
    >
      <UButton
        v-if="!decidingError && !blocked"
        type="submit"
        form="cafe-request-form"
        label="Send request"
        icon="i-lucide-send"
        :loading="saving"
        block
      />
      <UButton
        :label="blocked === 'waiting' ? 'View your request' : 'Back to your cafes'"
        :icon="blocked === 'waiting' ? 'i-lucide-hourglass' : 'i-lucide-arrow-left'"
        :to="CAFES_PATH"
        :color="blocked === 'waiting' ? 'primary' : 'neutral'"
        :variant="blocked === 'waiting' ? 'solid' : 'outline'"
        block
      />
      <p
        v-if="account && !blocked && !decidingError"
        class="text-center text-sm text-muted"
      >
        If approved, the cafe will belong to <span class="font-medium break-all text-default">{{ account.email }}</span>
      </p>
    </template>
  </TaskFrame>
</template>
