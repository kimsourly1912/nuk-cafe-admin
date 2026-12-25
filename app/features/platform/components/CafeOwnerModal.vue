<script setup lang="ts">
/**
 * Add owner, or Transfer ownership from `from` (step P2, D189): an existing account found with the
 * owner search (D185) or a new account with a temporary password, and a reason for the platform
 * team. A transfer adds the new owner and removes `from` in one save. A new account's password is
 * shown once, then the dialog closes only with Done. When the answer was lost, the server is asked
 * what it saved (never a second owner or transfer), and a lost password leads to the owner's
 * account, which gives a new one.
 */
import { useClipboard } from '@vueuse/core'
import type { FormSubmitEvent, RadioGroupItem } from '@nuxt/ui'
import type * as v from 'valibot'
import type { AddOwnerInput, TenantDetail, TenantOwner } from '#shared/contracts/tenants'
import { OWNERSHIP_REASON_MAX } from '#shared/contracts/tenants'
import { accountPath } from '../composables/useAccounts'
import { useCafeMutations } from '../composables/useCafes'
import { useOwnerChoice } from '../composables/useOwnerChoice'
import { ownedCafesLine } from '../schemas/cafe-form'
import type { OwnerForm } from '../schemas/owner-form'
import { emptyOwnerForm, ownerFormSchema, removalLine } from '../schemas/owner-form'
import OwnerAccountPicker from './OwnerAccountPicker.vue'

const props = defineProps<{ cafe: TenantDetail, from?: TenantOwner }>()
const emit = defineEmits<{ 'close': [saved: boolean], 'update:open': [open: boolean] }>()

const OWNER_CHOICES: RadioGroupItem[] = [
  { label: 'Use existing account', description: 'Keep their current password.', value: 'existing' },
  { label: 'Create new account', description: 'Generate a temporary password.', value: 'new' },
]

const initial = emptyOwnerForm()
const state = reactive<OwnerForm>(structuredClone(initial))
const { account, emailHasAccount, seed, chooseExistingAccount } = useOwnerChoice(state.owner)

const form = useTemplateRef('form')
useFormErrorRecheck(form)
const { addOwner, transferOwner } = useCafeMutations()
const saving = ref(false)
const password = ref<string | null>(null)
const clipboard = useClipboard({ source: () => password.value ?? '', copiedDuring: 2000 })
const unsaved = useModalUnsavedChanges(state, { initial, paused: saving, close: () => emit('close', false) })

const title = computed(() => props.from ? `Transfer ${props.from.name}'s ownership` : `Add an owner to ${props.cafe.name}`)
const description = computed(() => props.from
  ? `The new owner is added and ${props.from.name} removed in one step. ${removalLine(props.from)} They're signed out everywhere.`
  : 'They manage the cafe\'s menu, staff and payments in its admin. The other owners stay.')
const submitLabel = computed(() => props.from ? 'Transfer ownership' : 'Add owner')
const attempt = newCreateAttempt<AddOwnerInput>()
/** Nobody knows yet whether the last try was saved. */
const uncertain = ref(false)

/** What was saved, once the form is done: a password to show, or one that was lost. */
interface SavedOwner {
  id: string
  /** A new account, as saved; `undefined` for an existing one. */
  person?: { name: string, email: string }
  passwordLost: boolean
  /** Saved from an earlier try with other values than the form's last ones. */
  earlier: boolean
}
const saved = ref<SavedOwner>()
const heading = computed(() => {
  if (!saved.value) return title.value
  if (password.value) return 'Temporary password'
  if (saved.value.earlier) return 'Your first try was saved'
  return props.from ? 'Ownership transferred' : 'Owner added'
})

async function openAccount() {
  emit('close', true)
  await navigateTo(accountPath(saved.value!.id))
}

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof ownerFormSchema>>) {
  if (saving.value) return
  saving.value = true
  const body = { version: props.cafe.version, ...data }
  const request = { body, ...attempt }
  const result = props.from
    ? await transferOwner.execute({ cafe: props.cafe, owner: props.from, request })
    : await addOwner.execute({ cafe: props.cafe, request })
  saving.value = false
  if (!result.ok) {
    if (result.status === 'error' && !isSilentError(result.error)) {
      uncertain.value = result.error.retryable
      if (uncertain.value) attempt.unanswered.push(body)
      if (result.error.code === 'ACCOUNT_EXISTS' && data.owner.kind === 'new') emailHasAccount.value = data.owner.email
      form.value?.setErrors(Object.entries(result.error.fieldErrors ?? {})
        .flatMap(([name, messages]) => (messages[0] ? [{ name, message: messages[0] }] : [])))
    }
    return
  }
  unsaved.markClean()
  const { record, earlier } = result.data
  const { owner } = earlier ?? data
  if (!record.temporaryPassword && !record.passwordLost && !earlier) {
    emit('close', true)
    return
  }
  password.value = record.temporaryPassword
  saved.value = {
    id: record.ownerId,
    person: owner.kind === 'new' ? { name: owner.name, email: owner.email } : undefined,
    passwordLost: record.passwordLost,
    earlier: Boolean(earlier),
  }
}
</script>

<template>
  <AppModal
    :title="heading"
    :description="saved ? undefined : description"
    :dismissible="!saved && !saving"
    :close="!saved"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <div
        v-if="password"
        class="space-y-4 text-sm"
      >
        <p v-if="saved?.person">
          Give this password to <span class="font-medium">{{ saved.person.name }}</span> ({{ saved.person.email }}).
          They choose their own at their first sign-in.
        </p>
        <div class="flex items-center gap-2">
          <code
            class="flex-1 rounded-md bg-elevated px-3 py-2 text-center font-mono text-lg tracking-wider"
            data-testid="temporary-password"
          >{{ password }}</code>
          <UButton
            v-if="clipboard.isSupported.value"
            :icon="clipboard.copied.value ? 'i-lucide-check' : 'i-lucide-copy'"
            :label="clipboard.copied.value ? 'Copied' : 'Copy'"
            color="neutral"
            variant="outline"
            @click="clipboard.copy()"
          />
        </div>
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="It won't be shown again"
          description="Hand it over in person or through a private channel, once you're sure it's them."
        />
      </div>
      <div
        v-else-if="saved"
        class="space-y-4 text-sm"
      >
        <p>
          <template v-if="saved.person">
            <span class="font-medium">{{ saved.person.name }}</span> ({{ saved.person.email }}) now owns {{ cafe.name }}.
          </template>
          <template v-if="saved.earlier">
            Your later changes weren't saved, and nobody else was added.
          </template>
        </p>
        <UAlert
          v-if="saved.passwordLost"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="The temporary password can't be shown"
          description="The connection dropped before it arrived. Open the owner's account and set a new temporary password."
        />
      </div>
      <UForm
        v-else
        id="owner-form"
        ref="form"
        :schema="ownerFormSchema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UAlert
          v-if="uncertain && !saving"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="No answer from the server"
          :description="from
            ? 'The ownership may have been transferred. Press Transfer ownership again to find out: it won\'t be transferred twice.'
            : 'The owner may have been added. Press Add owner again to find out: nobody will be added twice.'"
        />
        <URadioGroup
          v-model="state.owner.kind"
          :items="OWNER_CHOICES"
          variant="card"
          orientation="horizontal"
          legend="Owner account"
          :ui="{ legend: 'sr-only', fieldset: 'max-sm:flex-col', item: 'flex-1' }"
        />

        <template v-if="state.owner.kind === 'existing'">
          <UFormField
            label="Account"
            name="owner.userId"
            help="Search registered customers, staff and owners by name or email."
            required
          >
            <OwnerAccountPicker
              v-model:account="account"
              :seed="seed"
              aria-label="Account"
              class="w-full"
            />
          </UFormField>
          <div
            v-if="account"
            class="space-y-1 rounded-md bg-elevated/50 p-3 text-sm"
            data-testid="chosen-owner"
          >
            <p class="font-medium text-highlighted">
              {{ account.name }}
            </p>
            <p class="break-all text-muted">
              {{ account.email }}
            </p>
            <p>{{ ownedCafesLine(account) }}</p>
          </div>
        </template>

        <template v-else>
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField
              label="Owner name"
              name="owner.name"
              required
            >
              <UInput
                v-model="state.owner.name"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="Email"
              name="owner.email"
              required
            >
              <UInput
                v-model="state.owner.email"
                type="email"
                class="w-full"
              />
            </UFormField>
          </div>
          <UAlert
            v-if="emailHasAccount"
            role="alert"
            color="warning"
            variant="subtle"
            icon="i-lucide-user-check"
            title="This email already has an account"
            description="Make them the owner with their current password instead."
            :actions="[{ label: 'Use existing account', color: 'neutral', variant: 'outline', onClick: chooseExistingAccount }]"
          />
        </template>

        <UFormField
          label="Reason"
          name="reason"
          help="For the platform team, e.g. the owner's request or how you checked it's them. It isn't shown to the cafe."
          required
        >
          <UTextarea
            v-model="state.reason"
            :maxlength="OWNERSHIP_REASON_MAX"
            :rows="3"
            autoresize
            class="w-full"
          />
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <template v-if="saved">
          <UButton
            v-if="saved.passwordLost"
            label="Open owner's account"
            color="neutral"
            variant="outline"
            @click="openAccount()"
          />
          <UButton
            label="Done"
            @click="emit('close', true)"
          />
        </template>
        <template v-else>
          <UButton
            label="Cancel"
            color="neutral"
            variant="outline"
            :disabled="saving"
            @click="unsaved.requestClose()"
          />
          <UButton
            type="submit"
            form="owner-form"
            :label="submitLabel"
            :loading="saving"
          />
        </template>
      </div>
    </template>
  </AppModal>
</template>
