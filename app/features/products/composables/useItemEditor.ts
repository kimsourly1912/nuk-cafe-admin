import type { CreateItemInput, MenuItem } from '#shared/contracts/menu-items'
import type { ApiError } from '~/utils/api-error'
import { useAuth } from '~/features/auth'
import { useModifierGroupOptions } from '~/features/modifier-groups'
import { useOptionSetOptions } from '~/features/option-sets'
import { ITEM_STATUS_LABELS } from '../utils/item-display'
import { isOutdatedGrid, ITEM_FORM_PARTS, optionSetFromLibrary, toCreateItemBody, toItemCopyForm, toItemForm, toUpdateItemBody, valueChanges, withLatestValues } from '../schemas/item-form'
import type { ItemForm } from '../schemas/item-form'
import { fetchItem, useItem, useItemMutations } from './useItems'

/** A new item's saves so far: the same key until it's saved, so it's never made twice. */
export interface CreateAttempt {
  key: string
  /** What was sent with it and never answered, and the form as it was then. */
  unanswered: { body: CreateItemInput, form: ItemForm }[]
}

/** What a reload brought: the parts both people changed, and option values added or archived. */
export interface ItemReloaded {
  overlap: string[]
  added: string[]
  removed: string[]
}

export interface ItemEditorOptions {
  /** The item to edit: loaded here. Omit (with `item`) to create a new one. */
  itemId?: string
  /** The item as already loaded ("Reopen" after a failed background save). */
  item?: MenuItem
  /** Restores unsaved input (used by "Reopen"). */
  draft?: ItemForm
  /** A new item's earlier saves (used by "Reopen"): the next one finds the item they may have made. */
  attempt?: CreateAttempt
  /** Duplicate (D154): a new item, filled from this item once it's loaded (no photo, "… (copy)"). */
  copyOf?: string
  /** The form arrived: the owner's unsaved-changes guard takes it as saved. */
  onLoaded: () => void
  /** Reload took someone else's newer version: what's saved now, for the unsaved-changes guard. */
  onReloaded: (saved: ItemForm) => void
  /** The new item was already made by an earlier save: what's saved now. The draft of a new item goes. */
  onContinued: (saved: ItemForm) => void
  /** A failed save after the editor was closed: offer to reopen it with this input. */
  reopen: (item: MenuItem | undefined, draft: ItemForm, attempt: CreateAttempt) => void
}

/**
 * The Menu item editor's state and save, shared by the slide-over (`ProductFormSlideover`) and the
 * route (`ProductEditorPage`, D90): each owns only its surface and its unsaved-changes guard.
 *
 * The API saves the item, its option sets and price grid, add-ons and availability rules under one
 * `version` (D60, D61), so the form sends everything at once, from the version it loaded. The save
 * continues if the editor is closed; a failure then offers "Reopen" with the input restored. A
 * refused save is also kept in `lastError`, shown inside the editor (a toast can't be reached while a
 * slide-over is open, D67). An archived item is read-only.
 *
 * Duplicate (`copyOf`, D154) opens a new item filled from another one (`toItemCopyForm`): unsaved
 * from the start, so closing it asks first.
 *
 * Someone else saved the item first (409, D41): `conflict`, and `reload()` takes their version
 * with this input on top, part by part (`ITEM_FORM_PARTS`, D153). `reloaded.overlap` names the parts
 * both changed, where this input won: the editor says so, and the next Save overwrites with it.
 *
 * Someone added or archived a value of its option sets in Options (`conflict` is `options`): the
 * item's version doesn't move, but the grid no longer fits, so the save is refused. The same
 * `reload()` brings the current values, for a new item and a restored draft too.
 *
 * A new item whose save got no answer (`uncertain`) may have been made: saving again sends the same
 * `Idempotency-Key`, so it finds that item instead of making another. When the form changed in
 * between, the editor continues from that item (`firstTry`) with the later changes on top, unsaved.
 *
 * "Save and publish" (a new item or a draft, D125) saves, then publishes the version the save
 * returned, through the list's own publish action. If the server refuses to publish (nothing to
 * sell yet, a category that holds sub-categories), the item stays saved as a draft and the editor
 * closes; the toast says it was saved but not published, and why. When that answer is lost, the item
 * is read again; still unknown, the toast says so and the list shows its status.
 */
export function useItemEditor(options: ItemEditorOptions) {
  const { itemId, item, draft, copyOf, onLoaded, onReloaded, onContinued, reopen } = options

  const opensItem = itemId !== undefined || item !== undefined
  const copying = !opensItem && copyOf !== undefined && !draft
  /** The item being loaded: the one edited, or the one a copy is made from. */
  const itemQuery = itemId && !item ? useItem(itemId) : copying && copyOf ? useItem(copyOf) : undefined
  /** The item as loaded when the editor opened: its `version` is what the save names. */
  const loaded = shallowRef<MenuItem | undefined>(item)
  /** Editing a saved item: opened as one, or made by an earlier save of this form. */
  const isEdit = computed(() => opensItem || loaded.value !== undefined)
  /** The item a copy was filled from (Duplicate). */
  const copiedFrom = shallowRef<MenuItem>()
  const ready = computed(() => (isEdit.value ? loaded.value !== undefined : !copying || copiedFrom.value !== undefined))
  const archived = computed(() => loaded.value?.status === 'archived')

  const { data: addOnLibrary } = useModifierGroupOptions()
  const optionSetLibrary = useOptionSetOptions()
  /** What counts as saved: the item as read (not the draft), so a reopened draft counts as unsaved. */
  const initial = toItemForm(item, addOnLibrary.value)
  const state = reactive<ItemForm>(cloneFormValue(draft ?? initial))
  /** `loaded` as a form: what this person's changes are measured from when someone else saved first. */
  let loadedForm = initial

  /** The line under the editor's title, on both surfaces. */
  const summary = computed(() => {
    if (loaded.value) return `Status: ${ITEM_STATUS_LABELS[loaded.value.status]}`
    if (!ready.value) return 'Loading…'
    const create = 'Create saves a draft; Create and publish also puts it on the menu.'
    return copiedFrom.value ? `A copy of "${copiedFrom.value.name}", without its photo. ${create}` : create
  })

  const { create, update, publish } = useItemMutations()
  const toast = useToast()
  /** A new item or a draft can be published from the form. */
  const canPublish = computed(() => !archived.value && (!isEdit.value || loaded.value?.status === 'draft'))
  const saving = ref(false)
  const uploading = ref(false)
  /** A photo uploading or failed to upload: unsaved until it's in the form, and Save waits (D160). */
  const photoPending = ref(false)
  /** Why Save waits for the photo, beside the Save button; empty when it doesn't. */
  const photoWait = computed(() => {
    if (uploading.value) return 'Waiting for the photo upload…'
    return photoPending.value ? 'The photo didn\'t upload: Try again, or Cancel it, before saving.' : ''
  })
  /** The last refused save, shown inside the editor. */
  const lastError = ref<string>()
  /** Someone else saved the item, or changed its option sets, since they were read: Save is refused until `reload()`. */
  const conflict = ref<'item' | 'options' | false>(false)
  const reloading = ref(false)
  /** The last reload; in `overlap`, this input was kept over theirs. */
  const reloaded = ref<ItemReloaded | null>(null)
  /** Shared with a reopened editor, so both name the same new item. */
  const attempt: CreateAttempt = options.attempt ?? { key: crypto.randomUUID(), unanswered: [] }
  /** The last save of a new item got no answer: it may have been made. */
  const uncertain = ref(attempt.unanswered.length > 0)
  /** An earlier unanswered save made the item after all; this form's later changes aren't saved yet. */
  const firstTry = ref(false)

  // Editing: fill the form once, when the item arrives. Later refetches don't touch it: the form
  // keeps the version it was opened with (a stale one is refused with 409).
  if (itemQuery && copying) {
    // A copy fills the form once; it stays unsaved (measured against an empty new item).
    watch(() => itemQuery.data.value, (next) => {
      if (!next || copiedFrom.value) return
      copiedFrom.value = next
      Object.assign(state, cloneFormValue(toItemCopyForm(next, addOnLibrary.value)))
    }, { immediate: true })
  }
  else if (itemQuery) {
    watch(() => itemQuery.data.value, (next) => {
      if (!next || loaded.value) return
      loaded.value = next
      loadedForm = toItemForm(next, addOnLibrary.value)
      Object.assign(state, cloneFormValue(loadedForm))
      onLoaded()
    }, { immediate: true })
  }

  let closed = false
  onScopeDispose(() => {
    closed = true
  })

  /**
   * Saves the form, and publishes it when asked (`canPublish` only). Resolves `ok` once saved: a
   * refused publish leaves a saved draft, reported by its own toast. On a refused save, the error
   * (also in `lastError`).
   */
  async function save(options: { publish?: boolean } = {}): Promise<{ ok: true } | { ok: false, error?: ApiError }> {
    const publishing = Boolean(options.publish && canPublish.value)
    if (photoPending.value || archived.value) return { ok: false }
    const input = cloneFormValue(state)
    const reopenAction = { label: 'Reopen', onClick: () => reopen(loaded.value, input, attempt) }
    const overrides = { errorActions: () => (closed ? [reopenAction] : []) }

    lastError.value = undefined
    conflict.value = false
    reloaded.value = null
    uncertain.value = false
    firstTry.value = false
    saving.value = true
    const result = loaded.value
      ? await update.execute({ id: loaded.value.id, name: input.name.trim(), body: toUpdateItemBody(input, loaded.value), publishing }, overrides)
      : await createNew(input, publishing, overrides)

    if (result.ok) {
      const saved = result.data
      // A new item someone published meanwhile (found by a second save) already is.
      if (publishing && saved.status === 'draft') await publish.execute({ id: saved.id, name: saved.name, version: saved.version, afterSave: true })
      saving.value = false
      return { ok: true }
    }
    saving.value = false
    if (result.status === 'continued' && closed) tellClosed(input.name.trim())
    if (result.status !== 'error') return { ok: false }
    if (result.error.code === 'VERSION_CONFLICT') conflict.value = 'item'
    else if (isOutdatedGrid(result.error)) {
      // Reload fixes it, not the field the server names.
      conflict.value = 'options'
      return { ok: false }
    }
    else if (!loaded.value && result.error.retryable) uncertain.value = true
    else if (!lastError.value) lastError.value = result.error.message
    return { ok: false, error: result.error }
  }

  /** The editor was closed while its save found an earlier try's item: only a toast can say so. */
  function tellClosed(name: string) {
    toast.add({
      title: lastError.value ? `"${name}" wasn't saved` : `Your last changes to "${name}" aren't saved yet`,
      description: lastError.value ?? 'Your first try was saved without them.',
      color: 'warning',
      icon: 'i-lucide-triangle-alert',
      actions: [{ label: 'Reopen', onClick: () => reopen(loaded.value, cloneFormValue(state), attempt) }],
    })
  }

  /**
   * Makes the new item, or finds the one an unanswered save already made. `continued`: that one
   * isn't what the form says now (`continueFrom`), or it's gone, so there is more to do here.
   */
  async function createNew(input: ItemForm, publishing: boolean, overrides: Parameters<typeof create.execute>[1]) {
    const body = toCreateItemBody(input)
    const result = await create.execute({ body, key: attempt.key, unanswered: attempt.unanswered.map(sent => sent.body), publishing }, overrides)
    if (result.ok) {
      const { record, earlier } = result.data
      if (record.status === 'archived') {
        startOver(input)
        lastError.value = 'Your first try was saved, but someone archived it since. Restore it from Menu items to use it, or save again to make a new one.'
        return { ok: false, status: 'continued' } as const
      }
      if (!earlier) return { ok: true, status: 'success', data: record } as const
      continueFrom(record, attempt.unanswered.find(sent => sent.body === earlier)!.form)
      return { ok: false, status: 'continued' } as const
    }
    if (result.status === 'error' && result.error.retryable) attempt.unanswered.push({ body, form: input })
    else if (result.status === 'error' && result.error.kind === 'not_found' && attempt.unanswered.length) {
      startOver(input)
      lastError.value = 'Your first try was saved, but it was deleted since. Save again to make a new one.'
    }
    return result
  }

  /** The next save makes a new item. A photo belongs to one item: the first try's stays with it. */
  function startOver(input: ItemForm) {
    const taken = new Set(attempt.unanswered.map(sent => sent.body.imageId))
    attempt.key = crypto.randomUUID()
    attempt.unanswered = []
    for (const form of [state, input]) {
      if (form.imageId && taken.has(form.imageId)) Object.assign(form, { imageId: undefined, imageUrl: undefined })
    }
  }

  /** The item an earlier save made is the one being edited now, with what changed since on top. */
  function continueFrom(made: MenuItem, sent: ItemForm) {
    const theirs = toItemForm(made, addOnLibrary.value)
    const { merged, overlap } = mergeFormChanges({ base: sent, mine: cloneFormValue(state), theirs, parts: ITEM_FORM_PARTS })
    loaded.value = made
    loadedForm = theirs
    onContinued(theirs)
    Object.assign(state, merged)
    firstTry.value = true
    // Someone else changed it before this press.
    if (made.version > 1 && overlap.length) reloaded.value = { overlap, added: [], removed: [] }
  }

  /**
   * Takes the newer version someone else saved and the option sets' current values, and keeps this
   * input on top (D153). The form stays unsaved: the next Save names the new version. An item
   * archived meanwhile can't be edited: its input stays in this browser (D151), offered back once
   * it's restored and opened again.
   */
  async function reload() {
    if (reloading.value) return
    reloading.value = true
    lastError.value = undefined
    const latest = await fetchLatest().catch(() => undefined)
    reloading.value = false
    if (!latest) {
      lastError.value = 'Couldn\'t load the latest version. Check the connection and try again.'
      return
    }
    if (latest.item?.status === 'archived') {
      conflict.value = false
      lastError.value = 'Someone archived this menu item meanwhile. Restore it from the list and open it again: your changes are kept in this browser.'
      return
    }
    const before = cloneFormValue(state)
    const theirs = latest.item ? toItemForm(latest.item, addOnLibrary.value) : loadedForm
    // First the same values on every side, so a value added in Options isn't taken for a change here.
    const current = (form: ItemForm) => withLatestValues(form, latest.optionSets, theirs.grid)
    const { merged, overlap } = mergeFormChanges({ base: current(loadedForm), mine: current(before), theirs, parts: ITEM_FORM_PARTS })
    if (latest.item) {
      loaded.value = latest.item
      loadedForm = theirs
      onReloaded(theirs)
    }
    Object.assign(state, merged)
    conflict.value = false
    reloaded.value = { overlap, ...valueChanges(before.optionSets, merged.optionSets) }
  }

  /** The item as saved now (none for a new one), and the current values of the form's option sets. */
  async function fetchLatest() {
    const item = loaded.value && await fetchItem(loaded.value.id)
    const ofItem = item ? toItemForm(item).optionSets : []
    // A set chosen here, not saved on the item yet: its values come from Options.
    if (state.optionSets.every(set => ofItem.some(s => s.id === set.id))) return { item, optionSets: ofItem }
    await optionSetLibrary.refresh()
    if (optionSetLibrary.error.value) throw optionSetLibrary.error.value
    return { item, optionSets: [...ofItem, ...optionSetLibrary.data.value.map(optionSetFromLibrary)] }
  }

  const auth = useAuth()
  /**
   * The input kept in this browser (D151), for both surfaces' unsaved-changes guard: one draft per
   * person and item (or one new item), so a crash in the slide-over is offered back on the page too.
   * None for an archived item (read-only) or before the item has loaded.
   */
  const keptDraft = {
    key: () => {
      const owner = auth.user.value?.userId
      if (!owner || archived.value || !ready.value) return null
      // A copy keeps its own draft: a "New menu item" draft isn't offered over it.
      return { owner, form: 'menu-item', record: loaded.value?.id ?? (copying ? `copy-${copyOf}` : 'new') }
    },
    version: () => loaded.value?.version,
  }

  return { isEdit, itemQuery, loaded, copiedFrom, summary, ready, archived, canPublish, initial, state, saving, uploading, photoPending, photoWait, lastError, conflict, reloading, reloaded, reload, uncertain, firstTry, keptDraft, save }
}
