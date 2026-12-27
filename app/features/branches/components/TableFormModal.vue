<script setup lang="ts">
/**
 * Add a table or change its name, area and seats (D91; D273: the shop designer draws its chairs).
 * Full screen on phones; stays open on an error with the input kept, the server's field errors on
 * their fields. When someone else saved the table first (409), Reload takes their version with this
 * person's changes on top (D153). A new table gets its QR code at once; when the server doesn't
 * answer, a second press finds the table the first one made, never a second one (`createOnce`). Open via `useOverlay().create(TableFormModal)`; emits `close(table)` with the table as saved.
 */
import type { DiningTable } from '#shared/contracts/branches'
import { TABLE_AREA_MAX, TABLE_LABEL_MAX, TABLE_SEATS_DEFAULT, TABLE_SEATS_MAX, TABLE_SEATS_MIN } from '#shared/contracts/branches'
import { fetchBranchTables, useTableMutations } from '../composables/useBranches'
import type { NewTable, TablesSurface } from '../composables/useBranches'

const studioEnabled = useRuntimeConfig().public.studio

const props = defineProps<{
  branchId: string
  /** The table to edit; omit to add one. */
  table?: DiningTable
  /** The counter's API for a manager (D198); the admin's by default. */
  surface?: TablesSurface
}>()
const emit = defineEmits<{ 'close': [saved?: DiningTable], 'update:open': [open: boolean] }>()

const toForm = (table?: Pick<DiningTable, 'label' | 'area' | 'seats'>) => ({ label: table?.label ?? '', area: table?.area ?? '', seats: table?.seats ?? TABLE_SEATS_DEFAULT })
const state = reactive(toForm(props.table))
/** The table as last read: a save names its version, and its values are what the input is compared with. */
const base = shallowRef(props.table)
const saving = ref(false)
const { isCompact: fullscreen } = useLayoutContext()
const unsaved = useModalUnsavedChanges(state, { paused: saving, close: () => emit('close') })
const { create, update } = useTableMutations(props.surface)

const touched = ref(false)
const labelIssue = computed(() => {
  const label = state.label.trim()
  if (!label) return 'Name is required'
  if (label.length > TABLE_LABEL_MAX) return `Max ${TABLE_LABEL_MAX} characters`
  return undefined
})
const areaIssue = computed(() => (state.area.trim().length > TABLE_AREA_MAX ? `Max ${TABLE_AREA_MAX} characters` : undefined))
const seatsIssue = computed(() => {
  const seats = state.seats
  if (!Number.isInteger(seats) || seats < TABLE_SEATS_MIN || seats > TABLE_SEATS_MAX) return `${TABLE_SEATS_MIN} to ${TABLE_SEATS_MAX} people`
  return undefined
})
/** The server's answer, until the field changes. */
const serverIssues = ref<{ label?: string, area?: string, seats?: string }>({})
const serverError = ref<string>()
watch(() => state.label, () => (serverIssues.value.label = undefined))
watch(() => state.area, () => (serverIssues.value.area = undefined))
watch(() => state.seats, () => (serverIssues.value.seats = undefined))

/** Someone else saved first (409): Save is refused until `reload()`. */
const conflict = ref(false)
const reloading = ref(false)
/** After Reload: what both changed, where this input was kept. */
const overlap = ref<string[]>()

/** The new table's `Idempotency-Key`, and what was sent with it and never answered. */
let createKey = crypto.randomUUID()
let unanswered: NewTable[] = []
/** The last try got no answer: it may have been saved. */
const uncertain = ref(false)
/** An earlier unanswered try was saved after all; this form's later changes aren't yet. */
const firstTry = ref<string>()

/** Adds the table, or finds the one an unanswered try already made. */
async function add(body: NewTable) {
  const result = await create.execute({ body, key: createKey, unanswered })
  if (result.ok) {
    const { record, earlier } = result.data
    if (record.status === 'archived') return startOver('archived')
    if (!earlier) {
      unsaved.markClean()
      emit('close', record)
      return
    }
    // The next save changes that table: only what was typed since is still to save.
    firstTry.value = record.label
    base.value = record
    const theirs = toForm(record)
    const { merged } = mergeFormChanges({ base: toForm(earlier), mine: { ...state }, theirs })
    unsaved.markClean(theirs)
    Object.assign(state, merged)
    return
  }
  if (result.status !== 'error') return
  if (result.error.retryable) {
    unanswered.push(body)
    uncertain.value = true
  }
  else if (result.error.kind === 'not_found' && unanswered.length) {
    startOver('deleted')
  }
  else {
    showError(result.error)
  }
}

/** The table an earlier try made is gone: the next save adds a new one. */
function startOver(change: 'archived' | 'deleted') {
  createKey = crypto.randomUUID()
  unanswered = []
  serverError.value = `Your first try was saved, but someone ${change} that table since. Save again to add a new one.`
}

function showError(error: ApiError) {
  const fieldErrors = error.fieldErrors ?? {}
  serverIssues.value = { label: fieldErrors.label?.[0], area: fieldErrors.area?.[0], seats: fieldErrors.seats?.[0] }
  if (!serverIssues.value.label && !serverIssues.value.area && !serverIssues.value.seats) serverError.value = error.message
}

/** Takes the version someone else saved, with this input on top (D153). */
async function reload() {
  const current = base.value
  if (!current || reloading.value) return
  reloading.value = true
  serverError.value = undefined
  try {
    const latest = (await fetchBranchTables(props.branchId, props.surface)).find(table => table.id === current.id)
    conflict.value = false
    if (latest?.status !== 'active') {
      serverError.value = `Someone ${latest ? 'archived' : 'deleted'} this table meanwhile, so it can't be saved.`
      return
    }
    const theirs = toForm(latest)
    const result = mergeFormChanges({
      base: toForm(current),
      mine: { ...state },
      theirs,
      parts: [{ label: 'Name', keys: ['label'] }, { label: 'Area', keys: ['area'] }, { label: 'Seats', keys: ['seats'] }],
    })
    base.value = latest
    unsaved.markClean(theirs)
    Object.assign(state, result.merged)
    overlap.value = result.overlap
  }
  catch {
    serverError.value = 'Couldn\'t load the latest version. Check the connection and try again.'
  }
  finally {
    reloading.value = false
  }
}

async function save() {
  touched.value = true
  if (labelIssue.value || areaIssue.value || seatsIssue.value || saving.value || conflict.value) return
  saving.value = true
  serverError.value = undefined
  overlap.value = undefined
  uncertain.value = false
  firstTry.value = undefined
  const label = state.label.trim()
  const area = state.area.trim() || null
  const { seats } = state
  if (!base.value) {
    await add({ branchId: props.branchId, label, area, seats })
    saving.value = false
    return
  }
  const result = await update.execute({ table: base.value, body: { label, area, seats } })
  saving.value = false
  if (result.ok) {
    unsaved.markClean()
    emit('close', result.data)
    return
  }
  if (result.status !== 'error') return
  if (result.error.code === 'VERSION_CONFLICT') {
    conflict.value = true
    return
  }
  showError(result.error)
}

useSubmitShortcut(save)
</script>

<template>
  <AppModal
    :title="base ? 'Edit table' : 'New table'"
    :description="base ? 'Its QR code stays the same.' : 'It gets its QR code at once.'"
    :fullscreen="fullscreen"
    @update:open="unsaved.onOpenChange"
  >
    <template #body>
      <form
        id="table-form"
        class="space-y-4"
        novalidate
        @submit.prevent="save"
      >
        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          title="This table has changed"
          description="Nothing was saved. Reload to get the latest version: what you typed stays in the form."
          :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: reloading, onClick: () => reload() }]"
        />
        <UAlert
          v-if="overlap"
          :color="overlap.length ? 'warning' : 'info'"
          variant="subtle"
          icon="i-lucide-git-merge"
          title="You have the latest version"
          :description="overlap.length ? `You both changed the ${previewList(overlap.map(part => part.toLowerCase()), overlap.length)}: yours are kept. Check them, then save.` : 'Their changes are in the form, with yours kept.'"
        />
        <UAlert
          v-if="firstTry"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="`Your first try was saved as “${firstTry}”`"
          description="What you changed since is still in the form, not saved yet: save again to put it on the same table."
        />
        <UAlert
          v-if="uncertain"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="No answer from the server"
          description="It may have been saved. Press Add table again to find out: it won't be added twice."
        />
        <UAlert
          v-if="serverError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="The table wasn't saved"
          :description="serverError"
        />
        <UFormField
          label="Name"
          required
          help="As customers see it, e.g. Table 01 or Patio 2."
          :error="serverIssues.label ?? (touched ? labelIssue : undefined)"
        >
          <UInput
            v-model="state.label"
            :disabled="saving"
            autocomplete="off"
            class="w-full"
            autofocus
            @blur="touched = true"
          />
        </UFormField>
        <UFormField
          label="Area"
          help="Optional, e.g. Main floor or Outdoor."
          :error="serverIssues.area ?? areaIssue"
        >
          <UInput
            v-model="state.area"
            :disabled="saving"
            autocomplete="off"
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Seats"
          :help="studioEnabled ? 'How many people sit here. The shop designer draws as many chairs.' : 'How many people sit here.'"
          :error="serverIssues.seats ?? seatsIssue"
        >
          <UInputNumber
            v-model="state.seats"
            :min="TABLE_SEATS_MIN"
            :max="TABLE_SEATS_MAX"
            :disabled="saving"
            class="w-full"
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
          :text="base ? 'Save' : 'Add table'"
          :kbds="['meta', 'enter']"
        >
          <UButton
            type="submit"
            form="table-form"
            :label="base ? 'Save' : 'Add table'"
            :loading="saving"
            :disabled="Boolean(base) && (!unsaved.isDirty.value || conflict)"
          />
        </UTooltip>
      </div>
    </template>
  </AppModal>
</template>
