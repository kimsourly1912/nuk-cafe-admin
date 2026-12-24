<script setup lang="ts">
/**
 * Add or edit one add-on (D75): name, default price and pre-selected, saved in one call. The same
 * form for both; full screen on phones. The group's rules are checked before sending (a name used
 * by another active add-on, a price over the limit, more pre-selected than the maximum), and the
 * server's field errors land on their fields. The modal stays open on an error, input kept. Any
 * change to the group by someone else refuses the save (its version is the lock): Reload takes the
 * latest group, with this input on top part by part (D153).
 * Open via `useOverlay().create(AddOnFormModal)`; emits `close(group)` with the group as saved.
 */
import type { Modifier, ModifierGroup } from '#shared/contracts/menu-modifiers'
import { useModifierGroupMutations } from '../composables/useModifierGroups'
import type { FormPart } from '~/utils/form-value'
import type { AddOnForm, AddOnIssues } from '../schemas/modifier-group-form'
import { addOnIssues, toAddOnFields, toAddOnForm } from '../schemas/modifier-group-form'

const props = defineProps<{
  group: ModifierGroup
  /** The add-on to edit; omit to add one. */
  modifier?: Modifier
  /** Reads the group again, for the page too; `undefined` when that failed. */
  latestGroup: () => Promise<ModifierGroup | undefined>
}>()
const emit = defineEmits<{ 'close': [saved?: ModifierGroup], 'update:open': [open: boolean] }>()

const state = reactive<AddOnForm>(toAddOnForm(props.modifier))
/** The group and the add-on as last read: a save names the group's version. */
const group = shallowRef(props.group)
const modifier = shallowRef(props.modifier)
const saving = ref(false)
/** Someone else changed the group first (409): Save is refused until `reload()`. */
const conflict = ref(false)
const { isCompact: fullscreen } = useLayoutContext()
const unsaved = useModalUnsavedChanges(state, {
  paused: saving,
  close: () => {
    // Closed without Reload: the page behind still shows the group from before.
    if (conflict.value) void props.latestGroup()
    emit('close')
  },
})

const { addModifier, updateModifier } = useModifierGroupMutations()

// Checked as the user types, shown once a field was touched or a save was tried.
const issues = computed(() => addOnIssues(state, group.value, modifier.value))
const touched = reactive({ name: false, price: false, isDefault: false, all: false })
/** The server's answer, by field, until that field changes. */
const serverIssues = ref<AddOnIssues>({})
const serverError = ref<string>()
watch(() => state.name, () => (serverIssues.value.name = undefined))
watch(() => state.price, () => (serverIssues.value.price = undefined))
watch(() => state.isDefault, () => (serverIssues.value.isDefault = undefined))

const shown = (field: keyof AddOnIssues) => serverIssues.value[field] ?? ((touched[field] || touched.all) ? issues.value[field] : undefined)

const reloading = ref(false)
/** After Reload: the parts both changed, where this input was kept. */
const overlap = ref<string[]>()
const PARTS: FormPart<AddOnForm>[] = [{ label: 'Name', keys: ['name'] }, { label: 'Default price', keys: ['price'] }, { label: 'Preselected', keys: ['isDefault'] }]
const reloadedText = computed(() => {
  if (!modifier.value) return 'What you typed is still here. Press Add add-on to save it.'
  return overlap.value?.length
    ? `You both changed the ${previewList(overlap.value.map(part => part.toLowerCase()), overlap.value.length)}: yours are kept. Check them, then save.`
    : 'Their changes are in the form, with yours kept. Save to keep both.'
})

/** Takes the group someone else changed, with this input on top (D153). */
async function reload() {
  if (reloading.value) return
  reloading.value = true
  serverError.value = undefined
  const latest = await props.latestGroup()
  reloading.value = false
  if (!latest) {
    serverError.value = 'Couldn\'t load the latest version. Check the connection and try again.'
    return
  }
  conflict.value = false
  const editing = modifier.value && latest.modifiers.find(m => m.id === modifier.value!.id)
  if (latest.status === 'archived') {
    serverError.value = 'Someone archived this group meanwhile. Close this form and restore the group to change its add-ons.'
    return
  }
  if (modifier.value && editing?.status !== 'active') {
    serverError.value = editing ? 'Someone archived this add-on meanwhile. Close this form and restore the add-on to edit it.' : 'Someone deleted this add-on meanwhile, so it can\'t be saved.'
    return
  }
  const theirs = toAddOnForm(editing)
  const result = mergeFormChanges({ base: toAddOnForm(modifier.value), mine: { ...state }, theirs, parts: PARTS })
  group.value = latest
  modifier.value = editing
  unsaved.markClean(theirs)
  Object.assign(state, result.merged)
  overlap.value = result.overlap
}

async function save() {
  touched.all = true
  if (Object.keys(issues.value).length || saving.value || conflict.value) return
  saving.value = true
  serverError.value = undefined
  overlap.value = undefined
  const fields = toAddOnFields(state)
  const result = modifier.value
    ? await updateModifier.execute({ group: group.value, modifier: modifier.value, fields })
    : await addModifier.execute({ group: group.value, fields })
  saving.value = false
  if (result.ok) {
    unsaved.markClean()
    emit('close', result.data)
    return
  }
  if (result.status !== 'error') return
  conflict.value = result.error.code === 'VERSION_CONFLICT'
  if (conflict.value) return
  const fieldErrors = result.error.fieldErrors ?? {}
  serverIssues.value = {
    name: fieldErrors.name?.[0],
    price: fieldErrors.priceDeltaMinor?.[0],
    isDefault: fieldErrors.modifiers?.[0] ?? fieldErrors.isDefault?.[0],
  }
  if (!Object.values(serverIssues.value).some(Boolean)) serverError.value = result.error.message
}

useSubmitShortcut(save)
</script>

<template>
  <AppModal
    :title="modifier ? 'Edit add-on' : 'Add add-on'"
    :description="`In “${group.name}”. Menu items can set their own price.`"
    :fullscreen="fullscreen"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <form
        id="add-on-form"
        class="space-y-4"
        novalidate
        @submit.prevent="save"
      >
        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          title="Someone else changed this add-on group"
          description="Nothing was saved. Reload to get their changes: what you typed stays in the form."
          :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: reloading, onClick: () => reload() }]"
        />
        <UAlert
          v-if="overlap"
          :color="overlap.length ? 'warning' : 'info'"
          variant="subtle"
          icon="i-lucide-git-merge"
          title="Loaded the latest version"
          :description="reloadedText"
        />
        <UAlert
          v-if="serverError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="The add-on wasn't saved"
          :description="serverError"
        />
        <UFormField
          label="Name"
          required
          :error="shown('name')"
        >
          <UInput
            v-model="state.name"
            :disabled="saving"
            autocomplete="off"
            class="w-full"
            autofocus
            @blur="touched.name = true"
          />
        </UFormField>
        <UFormField
          label="Default price"
          help="Leave empty for free."
          :error="shown('price')"
        >
          <UInputNumber
            :model-value="state.price"
            :format-options="PRICE_FORMAT"
            :min="0"
            :step="0.05"
            :disabled="saving"
            placeholder="Free"
            inputmode="decimal"
            aria-label="Default price"
            class="w-40"
            @update:model-value="value => state.price = value ?? undefined"
            @blur="touched.price = true"
          />
        </UFormField>
        <UFormField :error="shown('isDefault')">
          <UCheckbox
            v-model="state.isDefault"
            label="Preselected"
            description="Chosen for the customer unless they change it."
            :disabled="saving"
            @update:model-value="touched.isDefault = true"
          />
        </UFormField>
      </form>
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
          :text="modifier ? 'Save' : 'Add'"
          :kbds="['meta', 'enter']"
        >
          <UButton
            type="submit"
            form="add-on-form"
            :label="modifier ? 'Save' : 'Add add-on'"
            :loading="saving"
            :disabled="conflict || (Boolean(modifier) && !unsaved.isDirty.value)"
          />
        </UTooltip>
      </div>
    </template>
  </AppModal>
</template>
