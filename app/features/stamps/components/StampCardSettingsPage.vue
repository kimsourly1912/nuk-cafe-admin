<script setup lang="ts">
/**
 * Stamp card (`/admin/stamp-card`, D348; page-patterns §3, the settings blueprint): on or off, how many
 * stamps make a free drink, which categories give one and what the drink may cost, beside the card as
 * customers will see it. One draft, one **Save**: in the navbar from `lg`, in the bottom bar below it.
 * Under it, three numbers. Someone else's save (409) keeps the input and offers Reload (D153).
 *
 * A cafe without it in its plan (D328) reads the page like the promotions': nothing can be changed, and
 * the button opens the plan window.
 */
import { STAMP_DEFAULTS, STAMP_GOALS } from '#shared/contracts/stamp-values'
import type { StampCardSettings } from '#shared/contracts/stamps'
import { useCategoryOptions } from '~/features/categories'
import { fetchStampSettings, useStampMutations, useStampSettings } from '../composables/useStampSettings'
import type { StampForm } from '../schemas/stamp-form'
import { mergeStampForm, stampCategories, stampFormSchema, toStampForm, toUpdateStampCardBody, withStampCategory } from '../schemas/stamp-form'
import StampCard from './StampCard.vue'

const { data, error, refresh } = useStampSettings()
const { save } = useStampMutations()
const { needs } = usePlan()
const need = computed(() => needs('stampCard'))

/** The saved card this draft is based on (its version is what Save names). */
const saved = shallowRef<StampCardSettings>()
const state = reactive<StampForm>({ enabled: STAMP_DEFAULTS.enabled, goal: STAMP_DEFAULTS.goal, categoryIds: [], maxValue: undefined })
const saving = ref(false)
const unsaved = useUnsavedChanges(state, { paused: saving })
const form = useTemplateRef('form')
useFormErrorRecheck(form)

// The draft starts from the first load only: a refresh (another tab saved) never replaces input.
watch(data, (settings) => {
  if (!settings || saved.value) return
  saved.value = settings
  Object.assign(state, toStampForm(settings))
  unsaved.markClean()
}, { immediate: true })

const categories = useCategoryOptions()
const tree = computed(() => stampCategories(categories.data.value, state.categoryIds))
const isChosen = (id: string) => state.categoryIds.includes(id)

/** Six stamps, as on a card halfway; the value as typed. */
const preview = computed(() => ({
  goal: state.goal,
  maxValueMinor: toMinor(state.maxValue ?? 0),
  stamps: 6,
  freeDrinks: 0,
}))
const totals = computed(() => (data.value ?? saved.value)?.totals)

const conflict = ref(false)
const reloading = ref(false)
/** After Reload: what both changed, where this input was kept. */
const overlap = ref<string[]>([])
const lastError = ref<string>()

async function submit() {
  if (!need.value) await form.value?.submit()
}

async function onSubmit() {
  if (saving.value || reloading.value || !saved.value || need.value) return
  saving.value = true
  lastError.value = undefined
  conflict.value = false
  const result = await save.execute(toUpdateStampCardBody(state, saved.value.version))
  saving.value = false
  if (result.ok) {
    overlap.value = []
    saved.value = result.data
    Object.assign(state, toStampForm(result.data))
    unsaved.markClean()
    return
  }
  if (result.status !== 'error') return
  if (result.error.code === 'VERSION_CONFLICT') {
    overlap.value = []
    conflict.value = true
    return
  }
  // A category archived meanwhile is refused by its place in the list.
  const fieldErrors = Object.entries(result.error.fieldErrors ?? {})
    .flatMap(([field, messages]) => (messages[0] ? [{ name: field === 'maxValueMinor' ? 'maxValue' : field.replace(/\.\d+$/, ''), message: messages[0] }] : []))
  form.value?.setErrors(fieldErrors)
  if (fieldErrors.length) void categories.refresh()
  else lastError.value = result.error.message
}

/** Someone else saved: their card is the new baseline, with only this person's changes on top. */
async function reload() {
  if (!saved.value || saving.value || reloading.value) return
  reloading.value = true
  lastError.value = undefined
  try {
    const latest = await fetchStampSettings()
    const theirs = toStampForm(latest)
    const result = mergeStampForm(toStampForm(saved.value), { ...state }, theirs)
    saved.value = latest
    unsaved.markClean(theirs)
    Object.assign(state, result.merged)
    form.value?.clear()
    overlap.value = result.overlap
    conflict.value = false
  }
  catch (reason) {
    lastError.value = getErrorMessage(reason)
  }
  finally {
    reloading.value = false
  }
}

useSubmitShortcut(submit)
</script>

<template>
  <UDashboardPanel
    id="stamp-card"
    class="page-narrow"
  >
    <template #header>
      <UDashboardNavbar title="Stamp card">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <PlanButton
            v-if="need"
            :need="need"
            label="Save"
          />
          <UTooltip
            v-else-if="saved"
            text="Save"
            :kbds="['meta', 'enter']"
          >
            <UButton
              label="Save"
              icon="i-lucide-save"
              class="hidden lg:inline-flex"
              :disabled="!unsaved.isDirty.value || reloading"
              :loading="saving"
              @click="submit()"
            />
          </UTooltip>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <ApiErrorAlert
        v-if="error && !saved"
        :error="error"
        title="Could not load the stamp card"
        @retry="refresh()"
      />
      <ListSkeleton
        v-else-if="!saved"
        label="Loading the stamp card…"
        variant="card"
      />
      <div
        v-else
        class="space-y-6"
      >
        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Someone else changed the stamp card"
          description="Reload to get their changes and keep your edits. Review the result before saving."
          :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: reloading, onClick: reload }]"
        />
        <UAlert
          v-if="overlap.length && unsaved.isDirty.value"
          color="warning"
          variant="subtle"
          title="You both changed the same settings"
          :description="`Your edits were kept for ${overlap.join(', ')}. Check them before saving.`"
        />
        <UAlert
          v-if="lastError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Not saved"
          :description="lastError"
        />

        <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
          <div
            class="lg:order-last"
            role="group"
            aria-label="Preview"
          >
            <StampCard :card="preview" />
          </div>

          <UCard variant="outline">
            <UForm
              id="stamp-card-form"
              ref="form"
              :schema="stampFormSchema"
              :state="state"
              :validate-on="['input', 'change']"
              :disabled="saving || Boolean(need)"
              class="space-y-6"
              @submit="onSubmit"
              @error="focusFirstInvalid"
            >
              <UFormField name="enabled">
                <USwitch
                  v-model="state.enabled"
                  :label="`Stamp card is ${state.enabled ? 'on' : 'off'}`"
                  aria-label="Stamp card"
                  description="Customers see it on their Orders page."
                  :ui="{ root: 'flex-row-reverse justify-between', wrapper: 'ms-0', label: 'font-semibold' }"
                />
              </UFormField>

              <UFormField
                label="Stamps for a free drink"
                name="goal"
                help="Customers keep their stamps when you change it. With a lower number, full cards become free drinks."
              >
                <URadioGroup
                  v-model="state.goal"
                  :items="STAMP_GOALS.map(value => ({ label: String(value), value }))"
                  variant="card"
                  orientation="horizontal"
                  aria-label="Stamps for a free drink"
                  :ui="{ fieldset: 'grid grid-cols-3 gap-3', item: 'w-full' }"
                />
              </UFormField>

              <UFormField
                label="Which items give a stamp"
                name="categoryIds"
                help="Everything in a category, with its sub-categories."
              >
                <ApiErrorAlert
                  v-if="categories.error.value && !tree.length"
                  :error="categories.error.value"
                  title="Could not load the categories"
                  @retry="categories.refresh()"
                />
                <p
                  v-else-if="!tree.length"
                  class="text-sm text-muted"
                >
                  {{ categories.loading.value ? 'Loading the categories…' : 'Your menu has no categories yet.' }}
                </p>
                <ul
                  v-else
                  class="grid gap-x-4 gap-y-3 sm:grid-cols-2"
                  aria-label="Which items give a stamp"
                >
                  <li
                    v-for="main in tree"
                    :key="main.id"
                    class="space-y-2"
                  >
                    <!-- Each its own field: they'd all take this one's id and label (ui.md, Forms). -->
                    <UFormField>
                      <UCheckbox
                        :model-value="isChosen(main.id)"
                        :label="main.name"
                        :description="main.archived ? 'Archived' : undefined"
                        :ui="{ label: 'font-medium wrap-break-word' }"
                        @update:model-value="on => state.categoryIds = withStampCategory(state.categoryIds, main, on === true)"
                      />
                    </UFormField>
                    <UFormField
                      v-for="sub in main.subs"
                      :key="sub.id"
                      class="ms-6"
                    >
                      <UCheckbox
                        :model-value="isChosen(main.id) || isChosen(sub.id)"
                        :disabled="isChosen(main.id)"
                        :label="sub.name"
                        :description="sub.archived ? 'Archived' : undefined"
                        :ui="{ label: 'wrap-break-word' }"
                        @update:model-value="on => state.categoryIds = withStampCategory(state.categoryIds, sub, on === true)"
                      />
                    </UFormField>
                  </li>
                </ul>
              </UFormField>

              <UFormField
                label="The free drink costs up to"
                name="maxValue"
                help="For a drink that costs more, the customer pays the rest."
              >
                <UInputNumber
                  :model-value="state.maxValue"
                  :format-options="PRICE_FORMAT"
                  :min="0"
                  :step="0.25"
                  class="w-36"
                  @update:model-value="value => state.maxValue = value ?? undefined"
                />
              </UFormField>
            </UForm>
          </UCard>
        </div>

        <dl
          v-if="totals"
          class="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <StatCard
            label="Customers with a card"
            :value="totals.customers.toLocaleString('en-US')"
          />
          <StatCard
            label="Free drinks waiting"
            :value="totals.freeDrinksWaiting.toLocaleString('en-US')"
          />
          <StatCard
            label="Free drinks used"
            :value="totals.freeDrinksUsed.toLocaleString('en-US')"
          />
        </dl>
      </div>

      <BottomActionBar
        label="Save"
        :open="!need && (unsaved.isDirty.value || saving)"
        expanded="hidden"
      >
        <p class="min-w-0 flex-1 text-sm text-muted">
          Unsaved changes
        </p>
        <UButton
          type="submit"
          form="stamp-card-form"
          label="Save"
          icon="i-lucide-save"
          :loading="saving"
          :disabled="reloading"
        />
      </BottomActionBar>
    </template>
  </UDashboardPanel>
</template>
