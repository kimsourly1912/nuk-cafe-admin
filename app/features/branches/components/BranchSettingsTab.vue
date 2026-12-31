<script setup lang="ts">
/**
 * Branch settings (D91; page-patterns §3, the settings blueprint): one draft, one **Save changes**
 * that sends it whole. Status cards (open now, time zone, today's hours) show what's saved; the
 * Branch information and Weekly hours sections edit the draft. Save sits in the navbar from `lg`
 * (the page calls `save`, exposed) and in the bottom bar below it, while the draft has changes.
 * Leaving with changes asks first. Someone else's save (409) keeps the input and offers Reload.
 */
import type { BranchSettings } from '#shared/contracts/branches'
import { useAuth } from '~/features/auth'
import { fetchBranchSettings, useBranchMutations } from '../composables/useBranches'
import type { BranchForm } from '../schemas/branch-form'
import { branchFormSchema, formFieldOf, isClosedAllWeek, mergeBranchForm, toBranchForm, toUpdateBranchBody } from '../schemas/branch-form'
import BranchHoursEditor from './BranchHoursEditor.vue'

const exploreEnabled = useRuntimeConfig().public.explore

const props = defineProps<{
  settings: BranchSettings
  /** Over the cafe's plan (D328): everything shows, nothing can be changed. */
  locked?: boolean
}>()
const emit = defineEmits<{ saved: [settings: BranchSettings] }>()

/** The saved settings this draft is based on (its version is what Save names). */
const saved = shallowRef(props.settings)
const state = reactive<BranchForm>(toBranchForm(props.settings))
const saving = ref(false)
const auth = useAuth()
const searchInput = useSelectSearch({ placeholder: 'Search time zones…' })
const unsaved = useUnsavedChanges(state, {
  paused: saving,
  // Hours take a while to enter: kept in this browser until saved (D151).
  draft: {
    key: () => (auth.user.value ? { owner: auth.user.value.userId, form: 'branch-settings', record: saved.value.id } : null),
    version: () => saved.value.version,
  },
})

const { update, resume } = useBranchMutations()
// Online orders paused from the counter (D199): said here, and an owner can end it.
const paused = computed(() => (saved.value.openNow && saved.value.pause.pausedUntil ? saved.value.pause : null))
const pauseDetail = computed(() => [paused.value?.pausedByName && `By ${paused.value.pausedByName}`, paused.value?.reason].filter(Boolean).join(' · '))
async function resumeOrders() {
  const result = await resume.execute(saved.value.id)
  if (result.ok) {
    saved.value = { ...saved.value, pause: result.data }
    emit('saved', saved.value)
  }
}
const form = useTemplateRef('form')
useFormErrorRecheck(form)

// --- Status cards: what's saved ---
const todaysHours = computed(() => {
  const { hours, today } = saved.value
  const yesterday = today === 1 ? 7 : today - 1
  const overnight = hours.find(w => w.weekday === yesterday && isOvernight(w.startMinute, w.endMinute))
  const ranges = hours.filter(w => w.weekday === today).map(w => timeRange(w.startMinute, w.endMinute))
  if (overnight) ranges.unshift(timeRange(0, overnight.endMinute))
  return ranges.join(', ') || 'Closed today'
})

// Built from the saved zone, not the draft: picking a zone doesn't rebuild ~420 options (each needs a
// date formatter). The draft can only be a listed zone or the saved one.
const zones = computed(() => timezoneOptions(saved.value.timezone))

// The first order locks the time zone (D315): a draft kept from before, or an edit an order overtook,
// goes back to the branch's zone, so the other changes can be saved.
watch(() => saved.value.timezoneLocked && state.timezone !== saved.value.timezone, (locked) => {
  if (locked) state.timezone = saved.value.timezone
}, { immediate: true })

// --- Save ---
const conflict = ref(false)
const reloading = ref(false)
const overlappingFields = ref<string[]>([])
const lastError = ref<string>()

async function save() {
  await form.value?.submit()
}

async function onSubmit() {
  if (saving.value || reloading.value || props.locked) return
  saving.value = true
  lastError.value = undefined
  conflict.value = false
  const result = await update.execute({ branchId: saved.value.id, body: toUpdateBranchBody(state, saved.value.version, exploreEnabled ? saved.value : undefined) })
  saving.value = false
  if (result.ok) {
    overlappingFields.value = []
    saved.value = result.data
    Object.assign(state, toBranchForm(result.data))
    unsaved.markSaved()
    emit('saved', result.data)
    return
  }
  if (result.status !== 'error') return
  if (result.error.code === 'VERSION_CONFLICT') {
    overlappingFields.value = []
    conflict.value = true
    return
  }
  if (result.error.code === 'TIMEZONE_LOCKED') {
    saved.value = { ...saved.value, timezoneLocked: true }
    lastError.value = result.error.message
    return
  }
  const fieldErrors = Object.entries(result.error.fieldErrors ?? {})
    .flatMap(([field, messages]) => (messages[0] ? [{ name: formFieldOf(state, field), message: messages[0] }] : []))
  form.value?.setErrors(fieldErrors)
  if (!fieldErrors.length) lastError.value = result.error.message
}

/** Use the latest settings as the clean baseline and keep only this owner's edits (D153). */
async function reload() {
  if (saving.value || reloading.value) return
  reloading.value = true
  lastError.value = undefined
  try {
    const latest = await fetchBranchSettings(saved.value.id)
    const theirs = toBranchForm(latest)
    const { merged, overlap } = mergeBranchForm(toBranchForm(saved.value), state, theirs)
    saved.value = latest
    unsaved.markClean(theirs)
    Object.assign(state, merged)
    form.value?.clear()
    overlappingFields.value = overlap
    conflict.value = false
    emit('saved', latest)
  }
  catch (error) {
    lastError.value = getErrorMessage(error)
  }
  finally {
    reloading.value = false
  }
}

function pastePin(event: ClipboardEvent) {
  const pair = event.clipboardData?.getData('text').split(',').map(value => value.trim())
  if (pair?.length !== 2 || pair.some(value => !value)) return
  event.preventDefault()
  state.latitude = pair[0]!
  state.longitude = pair[1]!
}

useSubmitShortcut(save)

const canSave = computed(() => unsaved.isDirty.value && !reloading.value)
defineExpose({ save, isDirty: canSave, saving })
</script>

<template>
  <div class="@container space-y-6">
    <div>
      <h2 class="text-lg font-semibold text-highlighted">
        Branch settings
      </h2>
      <p class="text-sm text-muted">
        Customer-facing details and the hours used to decide when the branch is open.
      </p>
    </div>

    <!-- What's saved. Phones: one card, a row each (it would fill the first screen as three; label over value until @md, Resume under the text); from @lg: cards, the status one across the row until there is room for three (@3xl) -->
    <dl class="divide-y divide-default rounded-lg border border-default bg-elevated/50 @lg:grid @lg:grid-cols-2 @3xl:grid-cols-3 @lg:gap-4 @lg:divide-y-0 @lg:border-0 @lg:bg-transparent">
      <div class="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-2 p-4 @md:flex @md:items-center @lg:col-span-2 @lg:grid @lg:grid-cols-[auto_1fr] @3xl:col-span-1 @lg:rounded-lg @lg:border @lg:border-default @lg:bg-elevated/50">
        <UChip
          :color="paused ? 'warning' : saved.openNow ? 'success' : 'neutral'"
          standalone
          inset
          size="3xl"
          class="mt-1 shrink-0 @md:mt-0"
        />
        <div class="min-w-0 flex-1 @md:flex @md:items-baseline @md:justify-between @md:gap-2 @lg:block">
          <dt class="text-sm text-muted">
            Current status
          </dt>
          <dd
            v-if="paused"
            class="font-semibold text-highlighted @lg:text-lg"
          >
            Paused until {{ formatTime(paused.pausedUntil!, { timeZone: saved.timezone }) }}
            <span
              v-if="pauseDetail"
              class="block text-sm font-normal text-muted"
            >{{ pauseDetail }}</span>
          </dd>
          <dd
            v-else
            class="font-semibold text-highlighted @lg:text-lg"
          >
            {{ saved.openNow ? 'Open now' : 'Closed now' }}
          </dd>
        </div>
        <UButton
          v-if="paused && !locked"
          label="Resume"
          icon="i-lucide-play"
          color="neutral"
          variant="outline"
          size="sm"
          class="shrink-0 col-start-2 justify-self-start @md:justify-self-auto @lg:justify-self-start"
          :loading="resume.isPending(saved.id)"
          @click="resumeOrders"
        />
      </div>
      <div class="flex items-start gap-3 p-4 @md:items-center @lg:rounded-lg @lg:border @lg:border-default @lg:bg-elevated/50">
        <UIcon
          name="i-lucide-clock"
          class="size-5 shrink-0 text-muted @lg:size-6"
        />
        <div class="min-w-0 flex-1 @md:flex @md:items-baseline @md:justify-between @md:gap-2 @lg:block">
          <dt class="text-sm text-muted">
            Time zone
          </dt>
          <dd class="truncate font-semibold text-highlighted @lg:text-lg">
            {{ utcOffset(saved.timezone) }}
            <span class="text-sm font-normal text-muted @lg:block">{{ cityOf(saved.timezone) }}</span>
          </dd>
        </div>
      </div>
      <div class="flex items-start gap-3 p-4 @md:items-center @lg:rounded-lg @lg:border @lg:border-default @lg:bg-elevated/50">
        <UIcon
          name="i-lucide-calendar"
          class="size-5 shrink-0 text-muted @lg:size-6"
        />
        <div class="min-w-0 flex-1 @md:flex @md:items-baseline @md:justify-between @md:gap-2 @lg:block">
          <dt class="text-sm text-muted">
            Today's hours
          </dt>
          <dd class="font-semibold text-highlighted @lg:text-lg">
            {{ todaysHours }}
          </dd>
        </div>
      </div>
    </dl>

    <FormDraftAlert
      v-if="!locked"
      :draft="unsaved.draft"
      record="branch"
    />
    <UAlert
      v-if="conflict"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Someone else changed these settings"
      description="Reload to get their changes and keep your edits. Review the result before saving."
      :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: reloading, onClick: reload }]"
    />
    <UAlert
      v-if="overlappingFields.length && unsaved.isDirty.value"
      color="warning"
      variant="subtle"
      title="You both changed the same settings"
      :description="`Your edits were kept for ${overlappingFields.join(', ')}. Check them before saving.`"
    />
    <UAlert
      v-if="lastError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Not saved"
      :description="lastError"
    />
    <UAlert
      v-if="isClosedAllWeek(state)"
      color="warning"
      variant="subtle"
      icon="i-lucide-store"
      title="Closed every day"
      description="Customers can only order while the branch is open. Switch on the days it opens."
    />

    <UForm
      id="branch-settings-form"
      ref="form"
      :schema="branchFormSchema"
      :state="state"
      :validate-on="['input', 'change']"
      :disabled="saving || locked"
      class="grid items-start gap-6 lg:grid-cols-5"
      @submit="onSubmit"
      @error="focusFirstInvalid"
    >
      <UCard
        variant="outline"
        class="lg:col-span-2"
      >
        <section
          aria-labelledby="branch-information"
          class="space-y-4"
        >
          <div>
            <h3
              id="branch-information"
              class="font-semibold text-highlighted"
            >
              Branch information
            </h3>
            <p class="text-sm text-muted">
              Shown to customers on the online menu.
            </p>
          </div>
          <UFormField
            label="Branch name"
            name="name"
            required
          >
            <UInput
              v-model="state.name"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Address"
            name="address"
          >
            <UTextarea
              v-model="state.address"
              :rows="2"
              autoresize
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Phone"
            name="phone"
          >
            <PhoneInput
              v-model="state.phone"
              v-model:country="state.phoneCountry"
            />
          </UFormField>
          <UFormField
            label="Time zone"
            name="timezone"
            required
            :help="saved.timezoneLocked
              ? 'Locked since the first order: orders and reports are dated by this clock.'
              : 'Opening hours and menu availability follow this clock. It locks with the first order.'"
          >
            <USelectMenu
              v-model="state.timezone"
              :items="zones"
              value-key="value"
              :search-input="searchInput"
              :by="sameTimezone"
              :disabled="saved.timezoneLocked"
              virtualize
              aria-label="Time zone"
              class="w-full"
            />
          </UFormField>
          <fieldset
            v-if="exploreEnabled"
            class="space-y-2"
          >
            <legend class="text-sm font-medium text-highlighted">
              Explore map pin
            </legend>
            <p class="text-sm text-muted">
              Enter the branch coordinates, or paste both from Google Maps into either field. Saved coordinates are public.
            </p>
            <div class="grid gap-2 @md:grid-cols-2">
              <UFormField
                label="Latitude"
                name="latitude"
              >
                <UInput
                  v-model="state.latitude"
                  inputmode="decimal"
                  class="w-full"
                  @paste="pastePin"
                />
              </UFormField>
              <UFormField
                label="Longitude"
                name="longitude"
              >
                <UInput
                  v-model="state.longitude"
                  inputmode="decimal"
                  class="w-full"
                  @paste="pastePin"
                />
              </UFormField>
            </div>
          </fieldset>
        </section>
      </UCard>

      <UCard
        variant="outline"
        class="lg:col-span-3"
      >
        <BranchHoursEditor
          :model-value="state"
          :errors-form="form"
          :disabled="saving || locked"
        />
      </UCard>
    </UForm>

    <!-- Phones and tablets: Save at the bottom while there are changes (from lg it's in the navbar) -->
    <BottomActionBar
      label="Save"
      :open="!locked && (unsaved.isDirty.value || saving)"
      expanded="hidden"
    >
      <p class="min-w-0 flex-1 text-sm text-muted">
        Unsaved changes
      </p>
      <UButton
        type="submit"
        form="branch-settings-form"
        label="Save changes"
        icon="i-lucide-save"
        :loading="saving"
        :disabled="!canSave"
      />
    </BottomActionBar>
  </div>
</template>
