import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { CreateOnceRequest } from '~/utils/create-once'
import type { CreateBranchInput, CreateTableInput, DiningTable, UpdateBranchSettingsInput, UpdateTableInput } from '#shared/contracts/branches'
import type { CreateItemLookInput, CreateLayoutGroupInput, CreateLookInput, CustomItemLook, CustomLook, LayoutGroup, SaveLayoutInput, UpdateItemLookInput } from '#shared/contracts/shop-layout'

/** Staff lists show branch names. */
const AFFECTED = ['branches', 'staff']

/** A branch's settings and hours, with "open now" as the server saw it. */
export function useBranchSettings(branchId: string) {
  return useApiQuery(`branches:settings:${branchId}`, request => fetchBranchSettings(branchId, request))
}

/** Fresh settings (Reload after someone else saved). */
export const fetchBranchSettings = (branchId: string, request?: ApiFetchOptions) => apiClient.admin.branches.get({ branchId }, request)

/**
 * Where tables are managed (D198): the admin's Branch page, or a manager's counter, on its own API
 * (`table: ['manage']` there). The same tables either way, so they share the cache.
 */
export type TablesSurface = 'admin' | 'counter'

/** The surface's table procedures: the counter's and the admin's take the same inputs. */
const tablesOf = (surface: TablesSurface) => surface === 'counter' ? apiClient.counter.tables : apiClient.admin.tables

/** Every table of the branch, active and archived: a branch has few, so the page filters them itself. */
export function useBranchTables(branchId: string, surface: TablesSurface = 'admin') {
  return useApiQuery(`branches:tables:${branchId}`, request => fetchBranchTables(branchId, surface, request))
}

/** The tables for the print page, under a key of their own: a list read earlier may hold a replaced code. */
export function useTablesToPrint(branchId: string, surface: TablesSurface) {
  return useApiQuery(`branches:tables-to-print:${surface}:${branchId}`, request => fetchBranchTables(branchId, surface, request))
}

/** The tables as saved now (the edit form's Reload). */
export const fetchBranchTables = (branchId: string, surface: TablesSurface = 'admin', request?: ApiFetchOptions) => tablesOf(surface).list({ branchId, status: 'all' }, request)

export interface BranchSettingsSave {
  branchId: string
  body: UpdateBranchSettingsInput
}

export function useBranchMutations() {
  const nuxtApp = useNuxtApp()
  // Once per form, also when its answer was lost (`createOnce`); the branches are read again then too.
  const create = useMutation(
    (request: CreateOnceRequest<CreateBranchInput>) => createOnce(request, (body, idempotencyKey) => apiClient.admin.branches.create(body, { idempotencyKey })),
    {
      id: 'branches:create',
      key: ({ key }) => key,
      // An earlier try's branch doesn't have these values: the form says so instead.
      successMessage: ({ record, earlier }) => (earlier ? false : `Branch "${record.name}" added`),
      errorMessage: ({ body }) => `Could not add "${body.name}"`,
      // The plan's page counts branches too.
      invalidate: [...AFFECTED, 'plan'],
      onError: (error) => {
        if (!isSilentError(error)) void nuxtApp.runWithContext(() => invalidate(...AFFECTED, 'plan'))
      },
    },
  )

  const update = useMutation(
    (input: BranchSettingsSave) => apiClient.admin.branches.update({ ...input.body, branchId: input.branchId }),
    {
      id: 'branches:update',
      key: input => input.branchId,
      lock: input => `branch:${input.branchId}`,
      successMessage: 'Branch settings saved',
      errorMessage: 'Could not save the branch settings',
      invalidate: AFFECTED,
    },
  )
  // Pausing is the counter's (D199); an owner may end a pause from the Branch page.
  const resume = useMutation(
    (branchId: string) => apiClient.admin.branches.resume({ branchId }),
    {
      id: 'branches:resume',
      key: branchId => branchId,
      lock: branchId => `branch-pause:${branchId}`,
      successMessage: 'Online orders are on again',
      errorMessage: 'Could not resume online orders',
      invalidate: ['branches'],
    },
  )
  return { create, update, resume }
}

export interface NewTable extends CreateTableInput {
  branchId: string
}
export interface TableChange {
  table: DiningTable
}
export interface TableEdit extends TableChange {
  body: Omit<UpdateTableInput, 'version'>
}

const tableLock = (change: TableChange) => `dining-table:${change.table.id}`

/**
 * Listed tables (the very objects) that may no longer be what the server has: their QR code was
 * replaced or stopped, or a change failed without saying whether it was saved. A later read brings
 * new objects, so nothing has to be taken out, and the set keeps none of them alive.
 */
const outdated = shallowReactive(new WeakSet<DiningTable>())

/**
 * Table mutations on the admin's or the counter's API; each resolves to the table as it now is. A
 * failed change reads the tables again too: after a conflict, or a reply that never came, the list's
 * version and QR code may be old, and every retry from them would be refused.
 */
export function useTableMutations(surface: TablesSurface = 'admin') {
  const tables = tablesOf(surface)
  const nuxtApp = useNuxtApp()
  const readAgain = (error: ApiError, change?: TableChange) => {
    if (change) outdated.add(change.table)
    if (!isSilentError(error)) void nuxtApp.runWithContext(() => invalidate('branches'))
  }
  const at = (table: DiningTable) => ({ branchId: table.branchId, tableId: table.id, version: table.version })
  const create = useMutation(
    (request: CreateOnceRequest<NewTable>) => createOnce(request, (body, idempotencyKey) => tables.create(body, { idempotencyKey })),
    {
      id: `branches:${surface}:table-create`,
      key: ({ key }) => key,
      // An earlier try's table doesn't have these values: the form says so instead.
      successMessage: ({ record, earlier }) => (earlier || record.status !== 'active' ? false : `Table "${record.label}" added`),
      errorMessage: ({ body }) => `Could not add "${body.label}"`,
      invalidate: ['branches'],
      onError: error => readAgain(error),
    },
  )

  const update = useMutation(
    (input: TableEdit) => tables.update({ ...input.body, ...at(input.table) }),
    {
      id: `branches:${surface}:table-update`,
      key: tableLock,
      lock: tableLock,
      successMessage: (table: DiningTable) => `Table "${table.label}" saved`,
      errorMessage: input => `Could not save "${input.table.label}"`,
      invalidate: ['branches'],
      onError: readAgain,
    },
  )

  const archive = useMutation(
    (input: TableChange) => tables.archive(at(input.table)),
    {
      id: `branches:${surface}:table-archive`,
      key: tableLock,
      lock: tableLock,
      // Undo instead of asking (D152): the same QR code works again.
      undo: ([done]) => void (done && restore.execute({ ...done.input, table: done.data })),
      successMessage: (_, input) => `Table "${input.table.label}" archived · its QR code stops working until it's restored`,
      errorMessage: input => `Could not archive "${input.table.label}"`,
      invalidate: ['branches'],
      onSuccess: (_, input) => outdated.add(input.table),
      onError: readAgain,
    },
  )

  const restore = useMutation(
    (input: TableChange) => tables.restore(at(input.table)),
    {
      id: `branches:${surface}:table-restore`,
      key: tableLock,
      lock: tableLock,
      successMessage: (_, input) => `Table "${input.table.label}" restored`,
      errorMessage: input => `Could not restore "${input.table.label}"`,
      invalidate: ['branches'],
      onError: readAgain,
    },
  )

  const rotate = useMutation(
    (input: TableChange) => tables.rotateQr(at(input.table)),
    {
      id: `branches:${surface}:table-rotate`,
      key: tableLock,
      lock: tableLock,
      confirm: input => ({
        title: `Give "${input.table.label}" a new QR code?`,
        description: 'The printed QR code stops working at once. Print the new one and replace it on the table.',
        confirmLabel: 'New QR code',
        danger: true,
      }),
      successMessage: (_, input) => `New QR code for "${input.table.label}"`,
      errorMessage: input => `Could not change the QR code of "${input.table.label}"`,
      invalidate: ['branches'],
      onSuccess: (_, input) => outdated.add(input.table),
      onError: readAgain,
    },
  )

  /**
   * Deletes an archived table no order was placed at for good (D200). Owners only: the admin's
   * API has it, the counter's doesn't. The server refuses a table with orders (409 `TABLE_HAS_ORDERS`).
   */
  const remove = useMutation(
    (input: TableChange) => apiClient.admin.tables.delete(at(input.table)),
    {
      id: `branches:${surface}:table-delete`,
      key: tableLock,
      lock: tableLock,
      removes: true,
      confirm: input => ({
        title: `Delete "${input.table.label}" permanently?`,
        description: 'No order was placed at it. Its QR code never works again, and it can\'t be restored.',
        confirmLabel: 'Delete permanently',
        danger: true,
      }),
      successMessage: (_, input) => `Table "${input.table.label}" deleted`,
      errorMessage: input => `Could not delete "${input.table.label}"`,
      invalidate: ['branches'],
      onError: readAgain,
    },
  )

  const isBusy = (tableId: string) => [update, archive, restore, rotate, remove].some(m => m.isPending(`dining-table:${tableId}`))
  /** Deleted: hidden until the refetch arrives. */
  const isRemoved = (tableId: string) => remove.isRemoved(`dining-table:${tableId}`)

  /** Its QR code may no longer work: not to be shown or printed until the tables are read again. */
  const isOutdated = (table: DiningTable) => outdated.has(table)

  return { create, update, archive, restore, rotate, remove, isBusy, isRemoved, isOutdated }
}

/**
 * A branch's shop layout (D273) and its active tables, on the admin's API. Table changes invalidate
 * `branches`, so an archived table leaves the layout's list here too.
 */
export function useBranchLayout(branchId: string, options: { immediate?: boolean } = {}) {
  return useApiQuery(`branches:layout:${branchId}`, request => fetchBranchLayout(branchId, request), options)
}

/** The layout as saved now (the stale-save flow reads it without touching the editor's draft). */
export const fetchBranchLayout = (branchId: string, request?: ApiFetchOptions) => apiClient.admin.layout.get({ branchId }, request)

/** The layout's version history (ISS-027), newest first; read when the History panel opens. */
export function useLayoutHistory(branchId: string) {
  return useApiQuery(`branches:layout-history:${branchId}`, request => apiClient.admin.layout.history({ branchId }, request), { immediate: false })
}

/** One version's layout, to restore in the editor. */
export const fetchLayoutVersion = (branchId: string, version: number) => apiClient.admin.layout.version({ branchId, version: String(version) })

export interface LayoutSave {
  branchId: string
  body: SaveLayoutInput
  /** An autosave (ISS-027): no success toast, the status says it. */
  quiet?: boolean
}

/** Saves the whole layout as one versioned change; resolves to the layout as saved. */
export function useLayoutMutations() {
  const save = useMutation(
    (input: LayoutSave) => apiClient.admin.layout.save({ ...input.body, branchId: input.branchId }),
    {
      id: 'branches:layout-save',
      key: input => input.branchId,
      lock: input => `branch-layout:${input.branchId}`,
      successMessage: (_, input) => (input.quiet ? false : 'Shop layout saved'),
      errorMessage: 'Could not save the shop layout',
    },
  )
  return { save }
}

/**
 * The cafe's own table looks (D273, step 3a), for every branch: `branches:looks`. A look's change
 * invalidates `branches`, so open layouts and this list follow.
 */
export function useLooks(options: { immediate?: boolean } = {}) {
  return useApiQuery('branches:looks', request => apiClient.admin.looks.list(undefined, request), options)
}

const lookLock = (input: { look: CustomLook }) => `furniture-look:${input.look.id}`

export function useLookMutations() {
  const create = useMutation(
    (input: CreateLookInput) => apiClient.admin.looks.create(input),
    {
      id: 'branches:look-create',
      key: input => input.name.toLowerCase(),
      successMessage: look => `Look "${look.name}" saved`,
      errorMessage: input => `Could not save "${input.name}"`,
      invalidate: ['branches'],
    },
  )

  const update = useMutation(
    (input: { look: CustomLook, body: CreateLookInput }) => apiClient.admin.looks.update({ ...input.body, lookId: input.look.id, version: input.look.version }),
    {
      id: 'branches:look-update',
      key: lookLock,
      lock: lookLock,
      successMessage: look => `Look "${look.name}" saved`,
      errorMessage: input => `Could not save "${input.look.name}"`,
      invalidate: ['branches'],
    },
  )

  /** Deletes a look no placed table uses; the server refuses one in use and names its tables (409 `LOOK_IN_USE`). */
  const remove = useMutation(
    (input: { look: CustomLook }) => apiClient.admin.looks.delete({ lookId: input.look.id, version: input.look.version }),
    {
      id: 'branches:look-delete',
      key: lookLock,
      lock: lookLock,
      confirm: input => ({
        title: `Delete the look "${input.look.name}"?`,
        description: 'No table uses it. It can\'t be restored.',
        confirmLabel: 'Delete look',
        danger: true,
      }),
      successMessage: (_, input) => `Look "${input.look.name}" deleted`,
      errorMessage: input => `Could not delete "${input.look.name}"`,
      invalidate: ['branches'],
    },
  )

  return { create, update, remove }
}

/**
 * The cafe's own chair and fixture looks (D273, step 3d), for every branch: `branches:item-looks`.
 * A change invalidates `branches`, so open layouts and this list follow.
 */
export function useItemLooks(options: { immediate?: boolean } = {}) {
  return useApiQuery('branches:item-looks', request => apiClient.admin.itemLooks.list(undefined, request), options)
}

const itemLookLock = (input: { look: CustomItemLook }) => `furniture-item-look:${input.look.id}`

export function useItemLookMutations() {
  const create = useMutation(
    (input: CreateItemLookInput) => apiClient.admin.itemLooks.create(input),
    {
      id: 'branches:item-look-create',
      key: input => input.name.toLowerCase(),
      successMessage: look => `Look "${look.name}" saved`,
      errorMessage: input => `Could not save "${input.name}"`,
      invalidate: ['branches'],
    },
  )

  /** The whole look again, without its kind (a look's kind never changes). */
  const update = useMutation(
    (input: { look: CustomItemLook, body: Omit<UpdateItemLookInput, 'version'> }) => apiClient.admin.itemLooks.update({ ...input.body, lookId: input.look.id, version: input.look.version }),
    {
      id: 'branches:item-look-update',
      key: itemLookLock,
      lock: itemLookLock,
      successMessage: look => `Look "${look.name}" saved`,
      errorMessage: input => `Could not save "${input.look.name}"`,
      invalidate: ['branches'],
    },
  )

  /** Deletes a look no placed piece uses; the server refuses one in use and names its floors (409 `LOOK_IN_USE`). */
  const remove = useMutation(
    (input: { look: CustomItemLook }) => apiClient.admin.itemLooks.delete({ lookId: input.look.id, version: input.look.version }),
    {
      id: 'branches:item-look-delete',
      key: itemLookLock,
      lock: itemLookLock,
      confirm: input => ({
        title: `Delete the look "${input.look.name}"?`,
        description: 'No piece of furniture uses it. It can\'t be restored.',
        confirmLabel: 'Delete look',
        danger: true,
      }),
      successMessage: (_, input) => `Look "${input.look.name}" deleted`,
      errorMessage: input => `Could not delete "${input.look.name}"`,
      invalidate: ['branches'],
    },
  )

  return { create, update, remove }
}

/**
 * The cafe's saved groups (plan Phase 5, D284): pieces and walls to place again on any floor,
 * `layout-groups:list`. Placing one copies it into the layout; nothing else reads them.
 */
export function useLayoutGroups(options: { immediate?: boolean } = {}) {
  return useApiQuery('layout-groups:list', request => apiClient.admin.layoutGroups.list(undefined, request), options)
}

const groupLock = (input: { group: LayoutGroup }) => `layout-group:${input.group.id}`

export function useLayoutGroupMutations() {
  const create = useMutation(
    (input: CreateLayoutGroupInput) => apiClient.admin.layoutGroups.create(input),
    {
      id: 'branches:layout-group-create',
      key: input => input.name.toLowerCase(),
      successMessage: group => `Group "${group.name}" saved`,
      errorMessage: input => `Could not save "${input.name}"`,
      invalidate: ['layout-groups'],
    },
  )

  /** Deletes a saved group; the layouts holding its copies keep them. */
  const remove = useMutation(
    (input: { group: LayoutGroup }) => apiClient.admin.layoutGroups.delete({ groupId: input.group.id, version: input.group.version }),
    {
      id: 'branches:layout-group-delete',
      key: groupLock,
      lock: groupLock,
      confirm: input => ({
        title: `Delete the group "${input.group.name}"?`,
        description: 'Copies already placed stay where they are. It can\'t be restored.',
        confirmLabel: 'Delete group',
        danger: true,
      }),
      successMessage: (_, input) => `Group "${input.group.name}" deleted`,
      errorMessage: input => `Could not delete "${input.group.name}"`,
      invalidate: ['layout-groups'],
    },
  )

  return { create, remove }
}
