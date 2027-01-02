import type { DesignThing, MenuDesignContent } from '#shared/contracts/menu-designs'
import { DESIGN_THINGS_MAX } from '#shared/contracts/menu-designs'
import { nextId, pageHeight, round, withThing } from '../utils/design'
import { emptyHistory, recorded, redone, undone } from '../utils/history'

/** A thing to add, before it has an id. */
export type NewThing = DesignThing extends infer T ? T extends DesignThing ? Omit<T, 'id'> : never : never

/**
 * The design being edited (D346): every change is a new design, so undo keeps the old ones. A drag
 * or a slider shows each step with `preview` and becomes one undo step at `commit`.
 */
export function useDesignEditor(opened: MenuDesignContent) {
  const toast = useToast()
  const design = shallowRef(opened)
  const history = shallowRef(emptyHistory<MenuDesignContent>())
  const selectedId = ref<string | null>(null)
  /** The thing just added: it pops in once. */
  const addedId = ref<string | null>(null)
  /** The design before the change being shown. */
  let before: MenuDesignContent | null = null

  const selected = computed(() => design.value.things.find(thing => thing.id === selectedId.value) ?? null)
  watch(selected, (thing) => {
    if (!thing) selectedId.value = null
  })

  function preview(next: MenuDesignContent) {
    if (next === design.value) return
    before ??= design.value
    design.value = next
  }

  function commit() {
    if (before && !isSameFormValue(before, design.value)) history.value = recorded(history.value, before)
    before = null
  }

  /** The drag was broken off: back to where it started. */
  function cancel() {
    if (before) design.value = before
    before = null
  }

  /** One finished change. `keepsTemplate`: the page is still the template's own (its colors). */
  function change(next: MenuDesignContent, keepsTemplate = false) {
    commit()
    preview(keepsTemplate ? next : { ...next, untouched: false })
    commit()
  }

  const touched = (next: MenuDesignContent): MenuDesignContent => (next.untouched ? { ...next, untouched: false } : next)
  const previewThing = (id: string, edit: (thing: DesignThing) => DesignThing) => preview(touched(withThing(design.value, id, edit)))

  function changeThing(id: string, edit: (thing: DesignThing) => DesignThing) {
    commit()
    previewThing(id, edit)
    commit()
  }

  function step(move: typeof undone) {
    commit()
    const moved = move(history.value, design.value)
    if (!moved) return
    design.value = moved.value
    history.value = moved.history
  }

  function hasRoom(): boolean {
    if (design.value.things.length < DESIGN_THINGS_MAX) return true
    toast.add({ title: 'This page is full', description: `A design holds ${DESIGN_THINGS_MAX} things. Delete one to add another.`, color: 'warning', icon: 'i-lucide-triangle-alert' })
    return false
  }

  /** In the middle, or `middle` percent down the page, and selected. `height`: about how tall it is. */
  function add(thing: NewThing, options: { height: number, middle?: number }) {
    if (!hasRoom()) return
    const page = pageHeight(design.value.size)
    const id = nextId(design.value.things)
    const y = Math.max(2, Math.min(page - 8, (options.middle ?? page / 2) - options.height / 2))
    change({ ...design.value, things: [...design.value.things, { ...thing, id, x: round(50 - thing.w / 2), y: round(y) } as DesignThing] })
    addedId.value = id
    selectedId.value = id
  }

  function duplicate(id: string) {
    const thing = design.value.things.find(candidate => candidate.id === id)
    if (!thing || !hasRoom()) return
    const copyId = nextId(design.value.things)
    change({ ...design.value, things: [...design.value.things, { ...thing, id: copyId, x: round(thing.x + 3), y: round(thing.y + 3), locked: false }] })
    addedId.value = copyId
    selectedId.value = copyId
  }

  function remove(id: string) {
    change({ ...design.value, things: design.value.things.filter(thing => thing.id !== id) })
  }

  /** In front of everything, or behind it. */
  function restack(id: string, to: 'front' | 'back') {
    const thing = design.value.things.find(candidate => candidate.id === id)
    if (!thing) return
    const others = design.value.things.filter(candidate => candidate !== thing)
    change({ ...design.value, things: to === 'front' ? [...others, thing] : [thing, ...others] })
  }

  return {
    design: computed(() => design.value),
    selectedId,
    selected,
    addedId,
    canUndo: computed(() => history.value.past.length > 0),
    canRedo: computed(() => history.value.future.length > 0),
    undo: () => step(undone),
    redo: () => step(redone),
    preview,
    previewThing,
    commit,
    cancel,
    change,
    changeThing,
    add,
    duplicate,
    remove,
    restack,
    /** Another version took its place (Load the newest): what could be undone was the old one's. */
    reset(next: MenuDesignContent) {
      before = null
      design.value = next
      history.value = emptyHistory()
      selectedId.value = null
    },
  }
}
export type DesignEditor = ReturnType<typeof useDesignEditor>
