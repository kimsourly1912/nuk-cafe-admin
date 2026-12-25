<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import { loginRedirectTarget, useAuth } from '../composables/useAuth'
import { useKeepSignedIn } from '../composables/useKeepSignedIn'

const schema = v.object({
  email: v.pipe(v.string(), v.trim(), v.minLength(1, 'Email is required'), v.email('Enter an email address')),
  password: v.pipe(v.string(), v.minLength(1, 'Password is required')),
})
type Schema = v.InferOutput<typeof schema>

const state = reactive({ email: '', password: '' })
const loading = ref(false)
const assertActive = useAuthCompletion()
const identity = useSessionIdentity()
// Hidden by default: staff sign in at the counter, where customers can see the screen.
const showPassword = ref(false)
/**
 * Keep me signed in on this device (D286): off by default, and never remembered. Kept through the
 * two-step code and Google, and asked for once the sign-in succeeded (`enter`).
 */
const keepSignedIn = ref(false)
const keep = useKeepSignedIn()
const error = ref<string>()
/** After a password that needs a code (two-step sign-in, D188): the code step replaces the form. */
const codeStep = ref(false)
/**
 * A session the admin app refuses (D239), met on arriving here already signed in or after a refused
 * sign-in: `<WorkspaceRefused>` replaces the form. Until it's checked, the skeleton (D238).
 */
const { refused, checked, error: checkError, refresh: checkSession, admitted } = useRefusedSession('admin')

const route = useRoute()
const slug = useTenantSlug()
const { name, logoUrl } = useCafe()
const { login, finishLogin } = useAuth()
const { googleEnabled, known: providersKnown, error: providersError, refresh: refreshProviders } = useAccountProviders()
const googlePopup = useGoogleAuthPopup({ start: useGoogleAuthRequest(), finish: finishLogin, surface: 'admin' })

watch(admitted, async (allowed) => {
  if (allowed && !loading.value) await navigateTo(loginRedirectTarget(route.query.redirect, slug.value), { replace: true })
})

/**
 * Signed in: Keep me signed in if ticked (a refusal is a toast, the sign-in still stands), then on
 * to the admin.
 */
async function enter() {
  if (keepSignedIn.value) {
    await keep.execute(undefined)
    assertActive()
  }
  await navigateTo(loginRedirectTarget(route.query.redirect, slug.value))
}

// A failed step moves focus to what's wrong (page-patterns §5): the first invalid field, or the error.
const errorAlert = useTemplateRef<HTMLElement>('errorAlert')
const form = useTemplateRef('form')
useFormErrorRecheck(form)

async function onGoogleSignIn() {
  if (loading.value) return
  const startedIn = identity.generation.value
  loading.value = true
  error.value = undefined
  try {
    const step = await googlePopup.open()
    assertActive()
    if (step === 'two-factor') {
      codeStep.value = true
      state.password = ''
      return
    }
    await enter()
  }
  catch (e) {
    if (e instanceof WorkspaceRefusedError) await checkSession()
    else await showError(e)
  }
  finally {
    if (identity.generation.value !== startedIn) {
      state.email = ''
      state.password = ''
      showPassword.value = false
      keepSignedIn.value = false
    }
    loading.value = false
  }
}

async function onSubmit(event: FormSubmitEvent<Schema>) {
  if (loading.value) return
  loading.value = true
  error.value = undefined
  try {
    const step = await login(event.data)
    assertActive()
    if (step === 'two-factor') {
      codeStep.value = true
      state.password = ''
      return
    }
    await enter()
  }
  catch (e) {
    await showError(e)
  }
  finally {
    loading.value = false
  }
}

async function showError(e: unknown) {
  if (ApiError.from(e).kind === 'aborted') return
  if (e instanceof WorkspaceRefusedError) {
    refused.value = { email: state.email, access: e.access }
    state.password = ''
    return
  }
  error.value = typeof e === 'string' ? e : getErrorMessage(e)
  await nextTick()
  errorAlert.value?.focus()
}

/**
 * Try again after a check that failed (Q4): the whole check again. In: on to the admin. Refused with
 * somewhere to go: the panel says where. A customer (signed out again): the form with the reason.
 * The network again: the panel stays.
 */
const retrying = ref(false)
async function onRetry() {
  retrying.value = true
  try {
    await finishLogin()
    assertActive()
    await enter()
  }
  catch (e) {
    if (e instanceof WorkspaceRefusedError) {
      if (refused.value) refused.value = { ...refused.value, access: e.access }
      return
    }
    if (ApiError.from(e).kind === 'forbidden') {
      refused.value = null
      await showError(e)
    }
  }
  finally {
    retrying.value = false
  }
}

/** Use another account: signed out, the form again for the next person. */
function onSignedOut() {
  refused.value = null
  state.email = ''
  keepSignedIn.value = false
}

/** The code was right (D188): finish the sign-in as after a password alone. */
async function onCodeVerified() {
  loading.value = true
  try {
    await finishLogin()
    assertActive()
    await enter()
  }
  catch (e) {
    codeStep.value = false
    await showError(e)
  }
  finally {
    loading.value = false
  }
}

async function restart(message?: string) {
  codeStep.value = false
  if (message) await showError(message)
  else error.value = undefined
}
/** The picture panel beside the form from `sm` (`AuthAside`), kept while loading or refused. */
const aside = { title: 'Welcome back', text: 'Sign in to manage your cafe.' }
</script>

<template>
  <TaskFrameSkeleton
    v-if="((!checked || admitted) && !checkError) || (!providersKnown && !providersError)"
    :fields="2"
    cafe
  >
    <template #aside>
      <AuthAside v-bind="aside" />
    </template>
  </TaskFrameSkeleton>
  <SessionCheckError
    v-else-if="checkError"
    :error="checkError"
    @retry="checkSession()"
  >
    <template #aside>
      <AuthAside v-bind="aside" />
    </template>
  </SessionCheckError>
  <WorkspaceRefused
    v-else-if="refused"
    workspace="admin"
    :access="refused.access"
    :email="refused.email"
    :title="`${name} Admin`"
    :retrying="retrying"
    @signed-out="onSignedOut"
    @retry="onRetry"
  >
    <template #aside>
      <AuthAside v-bind="aside" />
    </template>
  </WorkspaceRefused>

  <TaskFrame v-else>
    <template #aside>
      <AuthAside v-bind="aside" />
    </template>
    <template #header>
      <div class="flex items-center gap-2">
        <CafeLogo
          :url="logoUrl"
          class="size-6"
        />
        <h1 class="text-lg font-semibold">
          {{ name }} Admin
        </h1>
      </div>
    </template>

    <TwoFactorCodeForm
      v-if="codeStep"
      v-model:saving="loading"
      form-id="login-form-code"
      @verified="onCodeVerified()"
      @restart="restart"
    />

    <UForm
      v-else
      id="login-form"
      ref="form"
      :schema="schema"
      :state="state"
      :disabled="loading"
      :validate-on="['input', 'change']"
      class="space-y-4"
      @submit="onSubmit"
      @error="focusFirstInvalid"
    >
      <SignInEndedAlert />
      <div
        v-if="error"
        ref="errorAlert"
        role="alert"
        tabindex="-1"
      >
        <UAlert
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="error"
        />
      </div>

      <ApiErrorAlert
        v-if="providersError"
        title="Could not check Google sign-in"
        :error="providersError"
        @retry="refreshProviders()"
      />
      <GoogleSignInButton
        :enabled="googleEnabled"
        :disabled="loading"
        :pending="googlePopup.pending.value"
        @click="onGoogleSignIn"
        @cancel="googlePopup.cancel()"
      />

      <UFormField
        label="Email"
        name="email"
        required
      >
        <UInput
          v-model="state.email"
          type="email"
          autocomplete="username"
          icon="i-lucide-mail"
          class="w-full"
        />
      </UFormField>

      <UFormField
        label="Password"
        name="password"
        required
      >
        <UInput
          id="password"
          v-model="state.password"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="current-password"
          icon="i-lucide-lock"
          class="w-full"
          :ui="{ trailing: 'pe-1' }"
        >
          <template #trailing>
            <UButton
              color="neutral"
              variant="link"
              size="sm"
              :icon="showPassword ? 'i-lucide-eye-off' : 'i-lucide-eye'"
              :aria-label="showPassword ? 'Hide password' : 'Show password'"
              :aria-pressed="showPassword"
              aria-controls="password"
              @click="showPassword = !showPassword"
            />
          </template>
        </UInput>
      </UFormField>
      <div class="-mt-2 flex justify-end">
        <ULink
          :to="{ path: '/forgot-password', query: { redirect: route.fullPath } }"
          class="text-sm text-primary"
        >
          Forgot password?
        </ULink>
      </div>

      <UCheckbox
        v-model="keepSignedIn"
        label="Keep me signed in on this device"
        description="For 30 days, on your own phone or computer. Leave it off on a shared device, such as the counter tablet."
        :ui="{ description: 'text-toned' }"
      />
    </UForm>

    <template #footer>
      <div class="flex w-full flex-col gap-2">
        <UButton
          type="submit"
          :form="codeStep ? 'login-form-code' : 'login-form'"
          :label="codeStep ? 'Verify' : 'Sign in'"
          block
          :loading="loading && !googlePopup.pending.value"
          :disabled="loading"
        />
        <UButton
          v-if="codeStep"
          label="Back"
          color="neutral"
          variant="subtle"
          block
          :disabled="loading"
          @click="restart()"
        />
      </div>
    </template>
  </TaskFrame>
</template>
