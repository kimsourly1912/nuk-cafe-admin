import { useTimeoutFn } from '@vueuse/core'
import * as v from 'valibot'
import type { CreateMenuDesignInput, MenuDesign, MenuDesignContent } from '#shared/contracts/menu-designs'
import { DESIGN_MAX_BYTES, designBytes, menuDesignContentSchema } from '#shared/contracts/menu-designs'
import { newCreateAttempt } from '~/utils/create-once'
import type { DesignEditor } from './useDesignEditor'
import { copyName, designKey, fetchMenuDesign, useMenuDesignMutations } from './useMenuDesigns'

/** How long after the last change a design saves itself. */
export const SAVE_AFTER_MS = 3000

interface Kept { design: MenuDesignContent, branchId: string }

/**
 * Saving a design (D345): by itself 3 seconds after the last change, or at once with Save, one
 * request at a time, each naming the version it read.
 *
 * - **Someone else saved first (409):** saving stops, the work stays on screen, and the person
 *   chooses: save it as a copy, or load the newest.
 * - **It failed:** it says so; the next change, or Save, tries again.
 * - **The answer never came:** it may have been saved, so the next try first reads the newest version.
 */
export function useDesignSaving(opened: MenuDesign, editor: DesignEditor) {
  const { create } = useMenuDesignMutations()
  const branchId = ref(opened.branchId)
  const version = ref(opened.version)
  const saved = shallowRef<Kept>({ design: opened.design, branchId: opened.branchId })
  const conflict = ref(false)
  const failure = ref<string | null>(null)
  /** Sent, and never answered. */
  let unanswered: Kept | null = null

  const isDirty = computed(() => branchId.value !== saved.value.branchId
    || (editor.design.value !== saved.value.design && !isSameFormValue(editor.design.value, saved.value.design)))

  const put = useMutation(
    (input: Kept & { version: number }) => apiClient.admin.menuDesigns.save({ designId: opened.id, ...input }),
    {
      id: 'menu-designs:save',
      key: () => opened.id,
      lock: () => designKey(opened.id),
      // The top bar says "Saved": no toast every few seconds.
      successMessage: false,
      errorMessage: 'The design was not saved',
    },
  )
  const saving = ref(false)

  const timer = useTimeoutFn(() => void save(), SAVE_AFTER_MS, { immediate: false })
  watch([editor.design, branchId], () => {
    if (isDirty.value && !conflict.value) timer.start()
    else timer.stop()
  })

  function refused(design: MenuDesignContent): string | null {
    if (designBytes(design) > DESIGN_MAX_BYTES) return 'This design is too large to save. Remove some things.'
    return v.safeParse(menuDesignContentSchema, design).success ? null : 'Something on this page can\'t be saved. Undo the last change.'
  }

  /** Whether everything on screen is saved now. */
  async function save(): Promise<boolean> {
    timer.stop()
    if (saving.value || conflict.value || !isDirty.value) return !isDirty.value
    const body: Kept = { design: editor.design.value, branchId: branchId.value }
    failure.value = refused(body.design)
    if (failure.value) return false
    saving.value = true
    await send(body)
    saving.value = false
    // Changed while it was saving.
    if (isDirty.value && !conflict.value && !failure.value) timer.start()
    return !isDirty.value
  }

  async function send(body: Kept) {
    if (unanswered) await findUnanswered(unanswered)
    const result = await put.execute({ ...body, version: version.value })
    if (result.ok) {
      version.value = result.data.version
      saved.value = body
      unanswered = null
    }
    else if (result.status === 'error') {
      if (result.error.code === 'VERSION_CONFLICT') conflict.value = true
      else failure.value = result.error.message
      if (result.error.retryable) unanswered = body
    }
    else failure.value = 'Nothing was changed.'
  }

  /** A save whose answer never came was made after all: go on from its version, or our own save reads as someone else's. */
  async function findUnanswered(sent: Kept) {
    const newest = await fetchMenuDesign(opened.id).catch(() => null)
    if (!newest) return
    unanswered = null
    if (newest.branchId !== sent.branchId || !isSameFormValue(newest.design, sent.design)) return
    version.value = newest.version
    saved.value = sent
  }

  // --- Someone else saved first ---

  const attempt = newCreateAttempt<CreateMenuDesignInput>()
  /** The work on screen as a new design; its id, or `null` when it couldn't be saved. */
  async function saveAsCopy(): Promise<string | null> {
    const body = { name: copyName(opened.name), branchId: branchId.value, design: editor.design.value, copyOf: opened.id }
    const result = await create.execute({ body, key: attempt.key, unanswered: attempt.unanswered })
    if (!result.ok) {
      if (result.status === 'error' && result.error.retryable) attempt.unanswered.push(body)
      return null
    }
    // An earlier try, whose answer never came, was saved: the changes made since go into it.
    if (result.data.earlier && !isSameFormValue(result.data.earlier, body)) {
      await apiClient.admin.menuDesigns.save({ designId: result.data.record.id, branchId: body.branchId, design: body.design, version: result.data.record.version })
    }
    markSaved()
    return result.data.record.id
  }

  function markSaved() {
    timer.stop()
    saved.value = { design: editor.design.value, branchId: branchId.value }
    conflict.value = false
    failure.value = null
  }

  /** The newest version instead of the work on screen. `false`: it couldn't be read, nothing changed. */
  async function loadNewest(): Promise<boolean> {
    const newest = await fetchMenuDesign(opened.id).catch(() => null)
    if (!newest) return false
    editor.reset(newest.design)
    branchId.value = newest.branchId
    version.value = newest.version
    markSaved()
    return true
  }

  return { branchId, isDirty, saving, conflict, failure, save, saveAsCopy, savingCopy: computed(() => create.pending), loadNewest }
}
export type DesignSaving = ReturnType<typeof useDesignSaving>
