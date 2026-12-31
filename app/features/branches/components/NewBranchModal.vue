<script setup lang="ts">
/**
 * Add a branch (D197): its name and time zone; address, phone, hours and tables are set on its page,
 * which opens after the save. Open via `useOverlay().create(NewBranchModal)`; emits `close(branch)`
 * with the branch as saved. A refused save (a name in use, the cafe's limit) shows inside the modal
 * with the input kept. When the server doesn't answer, a second press finds the branch the first one
 * made, never a second one (`createOnce`). Full screen on phones.
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import type { BranchSettings, CreateBranchInput } from '#shared/contracts/branches'
import { useBranchMutations } from '../composables/useBranches'
import { newBranchFormSchema, toCreateBranchBody } from '../schemas/branch-form'
import type { NewBranchForm } from '../schemas/branch-form'

const props = defineProps<{
  /** The time zone it starts with: another branch's (most branches of a cafe share one). */
  timezone?: string
}>()
const emit = defineEmits<{ 'close': [saved?: BranchSettings], 'update:open': [open: boolean] }>()

const start = (): NewBranchForm => ({ name: '', timezone: props.timezone ?? useRuntimeConfig().public.cafeTimeZone })
const state = reactive<NewBranchForm>(start())
const saving = ref(false)
const { isCompact: fullscreen } = useLayoutContext()
const searchInput = useSelectSearch({ placeholder: 'Search time zones…' })
const unsaved = useModalUnsavedChanges(state, { initial: start(), paused: saving, close: () => emit('close') })
const zones = computed(() => timezoneOptions(start().timezone))

const form = useTemplateRef('form')
useFormErrorRecheck(form)
useSubmitShortcut(() => form.value?.submit())

const { create } = useBranchMutations()
/** The last refused save, shown here: toasts are out of reach while the modal is open. */
const lastError = ref<string>()
/** The new branch's `Idempotency-Key`, and what was sent with it and never answered. */
const createKey = crypto.randomUUID()
const unanswered: CreateBranchInput[] = []
/** The last try got no answer: it may have been saved. */
const uncertain = ref(false)
/** An earlier unanswered try was saved after all, with other values than the form's. */
const madeEarlier = shallowRef<BranchSettings>()

async function onSubmit({ data }: FormSubmitEvent<NewBranchForm>) {
  if (madeEarlier.value) return open(madeEarlier.value)
  lastError.value = undefined
  uncertain.value = false
  saving.value = true
  const body = toCreateBranchBody(data)
  const result = await create.execute({ body, key: createKey, unanswered })
  saving.value = false
  if (!result.ok) {
    // Over the plan's limit: the plan window says it, over this form as it was (D328).
    if (result.status !== 'error' || isSilentError(result.error)) return
    if (result.error.retryable) {
      unanswered.push(body)
      uncertain.value = true
    }
    else {
      lastError.value = result.error.message
    }
    return
  }
  if (result.data.earlier) madeEarlier.value = result.data.record
  else open(result.data.record)
}

/** Its page is where a branch is changed. */
function open(branch: BranchSettings) {
  unsaved.markClean()
  emit('close', branch)
}
</script>

<template>
  <AppModal
    title="Add branch"
    description="It shares the cafe's menu, staff and customers. Set its opening hours next: it takes no orders until then."
    :fullscreen="fullscreen"
    :ui="{ footer: 'pb-[max(env(safe-area-inset-bottom),1rem)]' }"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <UForm
        id="new-branch-form"
        ref="form"
        :schema="newBranchFormSchema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving || Boolean(madeEarlier)"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UAlert
          v-if="madeEarlier"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="`Your first try was saved as “${madeEarlier.name}”`"
          description="No second branch was added. Open it to change its name or time zone."
        />
        <UAlert
          v-if="uncertain"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="No answer from the server"
          description="It may have been saved. Press Add branch again to find out: it won't be added twice."
        />
        <UAlert
          v-if="lastError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Not added"
          :description="lastError"
        />
        <UFormField
          label="Name"
          name="name"
          required
        >
          <UInput
            v-model="state.name"
            class="w-full"
            autofocus
          />
        </UFormField>
        <UFormField
          label="Time zone"
          name="timezone"
          required
          help="Opening hours and menu availability follow this clock."
        >
          <USelectMenu
            v-model="state.timezone"
            :items="zones"
            value-key="value"
            :search-input="searchInput"
            :by="sameTimezone"
            virtualize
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
          @click="unsaved.requestClose()"
        />
        <UTooltip
          :text="madeEarlier ? 'Open branch' : 'Add branch'"
          :kbds="['meta', 'enter']"
        >
          <UButton
            type="submit"
            form="new-branch-form"
            :label="madeEarlier ? 'Open branch' : 'Add branch'"
            :loading="saving"
          />
        </UTooltip>
      </div>
    </template>
  </AppModal>
</template>
