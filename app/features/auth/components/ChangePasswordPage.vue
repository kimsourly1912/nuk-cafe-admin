<script setup lang="ts">
/**
 * Change password (D52). Forced while the account is on a temporary password (the route
 * middleware sends every page here); otherwise reached from the user menu. Changing it signs the
 * account out on its other devices.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import { adminHomePath, loginRedirectTarget, useAuth } from '../composables/useAuth'
import { emptyPasswordForm, passwordFormSchema } from '../schemas/password-form'
import type { PasswordForm } from '../schemas/password-form'

const route = useRoute()
const slug = useTenantSlug()
const { user, mustChangePassword, changePassword, logout } = useAuth()
const toast = useToast()

// Decided when the page opens: after a successful change the flag clears, but the wording stays.
const forced = mustChangePassword.value

const state = reactive<PasswordForm>(emptyPasswordForm())
const saving = ref(false)
const assertActive = useAuthCompletion()
const error = ref<string>()
const showPasswords = ref(false)
/** The new password the server refused as breached, for the checklist (D210). */
const refusedPassword = ref<string>()
/** The last password Generate made: random, so the checklist skips its leaked-password check. */
const generatedPassword = ref<string>()
const unsaved = useUnsavedChanges(state, { paused: saving })

// A failed step moves focus to what's wrong (page-patterns §5): the first invalid field, or the error.
const errorAlert = useTemplateRef<HTMLElement>('errorAlert')
const form = useTemplateRef('form')
useFormErrorRecheck(form)

async function onSubmit({ data }: FormSubmitEvent<PasswordForm>) {
  saving.value = true
  error.value = undefined
  let cleared = false
  try {
    cleared = await changePassword(data.currentPassword, data.newPassword) === 'cleared'
    assertActive()
  }
  catch (e) {
    saving.value = false
    // A breached password is the new password's own error, and the checklist's red line.
    if (isBreachedPassword(e)) {
      refusedPassword.value = data.newPassword
      form.value?.setErrors([{ name: 'newPassword', message: BREACHED_PASSWORD_MESSAGE }])
      requestAnimationFrame(() => document.querySelector<HTMLElement>('#password-form [name="newPassword"]')?.focus())
      return
    }
    error.value = getErrorMessage(e)
    await nextTick()
    errorAlert.value?.focus()
    return
  }
  // Stays `saving` (button spinning, form locked) until the next page is up: the dashboard can
  // take a moment to load, and a re-enabled form looks like nothing happened.
  unsaved.markClean()
  toast.add(cleared
    ? { title: 'Temporary password no longer required', description: 'Use your new password the next time you sign in.', color: 'info' }
    : { title: 'Password changed', description: 'You were signed out on your other devices.', color: 'success', icon: 'i-lucide-circle-check' })
  try {
    const target = loginRedirectTarget(route.query.redirect, slug.value)
    await navigateTo(target.split(/[?#]/)[0] === route.path ? adminHomePath(slug.value) : target)
  }
  finally {
    saving.value = false
  }
}

/** The Generate button (D210): the new password in both fields, shown so it can be saved. */
function fillGenerated(password: string) {
  generatedPassword.value = password
  showPasswords.value = true
  for (const name of ['newPassword', 'confirmPassword']) {
    fillInput(document.querySelector<HTMLInputElement>(`#password-form [name="${name}"]`), password)
  }
}

const fields = [
  { name: 'currentPassword', label: forced ? 'Temporary password' : 'Current password', autocomplete: 'current-password' },
  { name: 'newPassword', label: 'New password', autocomplete: 'new-password' },
  { name: 'confirmPassword', label: 'Repeat new password', autocomplete: 'new-password' },
] as const
/** The picture panel beside the form from `sm` (`AuthAside`). */
const aside = { title: 'Keep your account secure', text: 'Choose a strong password you don\'t use anywhere else.' }
</script>

<template>
  <TaskFrame height="taller">
    <template #aside>
      <AuthAside
        v-bind="aside"
        :color-mode="false"
      />
    </template>
    <template #header>
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <h1 class="text-lg font-semibold">
            {{ forced ? 'Choose your password' : 'Change password' }}
          </h1>
          <p class="text-sm text-muted">
            <template v-if="forced">
              {{ user?.email }} was given a temporary password. Choose your own to continue.
            </template>
            <template v-else>
              {{ user?.email }}
            </template>
          </p>
        </div>
        <!-- `data-color-mode`: the `auth` layout hides its corner button. -->
        <UColorModeButton
          data-color-mode
          class="shrink-0"
        />
      </div>
    </template>

    <UForm
      id="password-form"
      ref="form"
      :schema="passwordFormSchema"
      :state="state"
      :validate-on="['input', 'change']"
      :disabled="saving"
      class="space-y-4"
      @submit="onSubmit"
      @error="focusFirstInvalid"
    >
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

      <div
        v-for="field in fields"
        :key="field.name"
        class="space-y-2"
      >
        <UFormField
          :label="field.label"
          :name="field.name"
          required
        >
          <UInput
            v-model="state[field.name]"
            :type="showPasswords ? 'text' : 'password'"
            :autocomplete="field.autocomplete"
            icon="i-lucide-lock"
            class="w-full"
            :ui="field.name === 'newPassword' ? { trailing: 'pe-1' } : undefined"
          >
            <template
              v-if="field.name === 'newPassword'"
              #trailing
            >
              <GeneratePasswordButton @generate="fillGenerated" />
            </template>
          </UInput>
        </UFormField>
        <PasswordRequirements
          v-if="field.name === 'newPassword'"
          :password="state.newPassword"
          :confirm="state.confirmPassword"
          :refused="refusedPassword"
          :generated="generatedPassword"
        />
      </div>

      <USwitch
        v-model="showPasswords"
        label="Show passwords"
      />
    </UForm>

    <template #footer>
      <UButton
        type="submit"
        form="password-form"
        label="Change password"
        block
        :loading="saving"
      />
      <div class="flex justify-center">
        <UButton
          v-if="forced"
          label="Log out"
          color="neutral"
          variant="ghost"
          block
          @click="logout()"
        />
        <UButton
          v-else
          label="Back"
          color="neutral"
          variant="subtle"
          block
          :to="loginRedirectTarget(route.query.redirect, slug)"
        />
      </div>
    </template>
  </TaskFrame>
</template>
