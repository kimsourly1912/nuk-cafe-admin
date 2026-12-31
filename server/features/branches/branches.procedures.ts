import * as v from 'valibot'
import { admin, api, branch, idempotencyKey, publicCafe, unlockedBranch } from '#server/orpc/base'
import { archiveTable, branchCounts, createBranch, createGroup, createItemLook, createLook, createTableOnce, deleteGroup, deleteItemLook, deleteLook, deleteTable, getBranchPause, getBranchSettings, getLayout, getLayoutSnapshot, getPublicExploreLayout, listAdminBranchOptions, listGroups, listItemLooks, listLayoutHistory, listLooks, listPublicBranches, listTables, pauseBranch, restoreTable, resumeBranch, rotateTableQr, saveLayout, scanTableToken, updateBranchSettings, updateItemLook, updateLook, updateTable } from '#server/features/branches'
import { requirePermission } from '#server/utils/access'
import { apiError, ErrorCodes, notFound } from '#server/utils/errors'

/**
 * A scanned table QR (D91, D140): global, a printed code has no cafe in it, so the token finds the
 * cafe. Unknown tokens, archived tables or branches and paused cafes are all 404.
 */
export const tablesProcedures = api.tables.router({
  scan: api.tables.scan.handler(({ input }) => scanTableToken(useDb(), input.token)),
})

/** A cafe's branches for anyone (D93). */
export const publicBranchesProcedures = api.public.branches.router({
  /** Every active branch with whether it's open now; the customer site starts here. */
  list: api.public.branches.list
    .use(publicCafe())
    .handler(({ context }) => listPublicBranches(useDb(), context.tenant.id, undefined, useRuntimeConfig(context.event).public.explore)),

  /** The opted-in branch's drawing, with no private dining records or staff metadata. */
  explore: api.public.branches.explore
    .use(publicCafe())
    .handler(({ context }) => {
      if (!useRuntimeConfig(context.event).public.explore) throw notFound('This branch')
      const branchId = readIdParam(context.event, 'branchId', 'This branch')
      setResponseHeader(context.event, 'Cache-Control', 'no-store')
      return getPublicExploreLayout(useDb(), context.tenant.id, branchId)
    }),
})

const tableIdOf = (event: Parameters<typeof readIdParam>[0]) => readIdParam(event, 'tableId', 'This table')

/** A branch's dining tables at the counter (D198): `table:manage`, a new QR `table:rotateQr`. */
export const counterTablesProcedures = api.counter.tables.router({
  list: api.counter.tables.list
    .use(branch({ table: ['manage'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, ...query } }) => listTables(useDb(), context.actor.tenantId, context.actor.branchId, query, useTableQr(context.event))),

  create: api.counter.tables.create
    .use(branch({ table: ['manage'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, branchId: _b, ...input } }) => createTableOnce(useDb(), context.actor, context.actor.branchId, input, context.idempotencyKey, useTableQr(context.event))),

  update: api.counter.tables.update
    .use(branch({ table: ['manage'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => updateTable(useDb(), context.actor, context.actor.branchId, tableIdOf(context.event), input, useTableQr(context.event))),

  archive: api.counter.tables.archive
    .use(branch({ table: ['manage'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => archiveTable(useDb(), context.actor, context.actor.branchId, tableIdOf(context.event), input, useTableQr(context.event))),

  restore: api.counter.tables.restore
    .use(branch({ table: ['manage'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => restoreTable(useDb(), context.actor, context.actor.branchId, tableIdOf(context.event), input, useTableQr(context.event))),

  rotateQr: api.counter.tables.rotateQr
    .use(branch({ table: ['rotateQr'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => rotateTableQr(useDb(), context.actor, context.actor.branchId, tableIdOf(context.event), input, useTableQr(context.event))),
})

/** Pausing online orders from the counter (D199). Reading it is anyone at the branch's. */
export const counterPauseProcedures = api.counter.pause.router({
  get: api.counter.pause.get
    .use(branch({ order: ['read'] }))
    .handler(({ context }) => getBranchPause(useDb(), context.actor.tenantId, context.actor.branchId)),

  pause: api.counter.pause.pause
    .use(branch({ branch: ['pause'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, ...input } }) => pauseBranch(useDb(), context.actor, context.actor.branchId, input)),

  resume: api.counter.pause.resume
    .use(branch({ branch: ['pause'] }))
    .handler(({ context, input }) => resumeBranch(useDb(), context.actor, context.actor.branchId, new Date(), input.expectedUntil)),
})

const branchIdOf = (event: Parameters<typeof readIdParam>[0]) => readIdParam(event, 'branchId', 'This branch')
const lookIdOf = (event: Parameters<typeof readIdParam>[0]) => readIdParam(event, 'lookId', 'This look')
const layoutVersion = v.pipe(v.string(), v.regex(/^[1-9]\d{0,8}$/), v.transform(Number))

/** A cafe's branches in its admin (D91, D197). */
export const adminBranchesProcedures = api.admin.branches.router({
  options: api.admin.branches.options
    .use(admin({ branch: ['read'] }))
    .handler(({ context }) => listAdminBranchOptions(useDb(), context.actor.tenantId)),

  counts: api.admin.branches.counts
    .use(admin({ branch: ['read'] }))
    .handler(({ context }) => branchCounts(useDb(), context.actor.tenantId)),

  /** Owners (D197); at most `MAX_BRANCHES`. */
  create: api.admin.branches.create
    .use(admin({ branch: ['create'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, ...input } }) => createBranch(useDb(), context.actor, input, context.idempotencyKey)),

  get: api.admin.branches.get
    .use(admin({ branch: ['read'] }))
    .handler(({ context }) => getBranchSettings(useDb(), context.actor.tenantId, branchIdOf(context.event))),

  /** Hours are a setting (security.md): changing them also needs `settings:manage`. */
  update: api.admin.branches.update
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(async ({ context, input: { slug: _s, branchId: _b, ...input } }) => {
      if (input.hours) await requirePermission(context.event, { settings: ['manage'] })
      return updateBranchSettings(useDb(), context.actor, branchIdOf(context.event), input)
    }),

  /** An owner takes online orders again from the Branch page (D199); pausing is the counter's. */
  resume: api.admin.branches.resume
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(({ context }) => resumeBranch(useDb(), context.actor, branchIdOf(context.event))),
})

/** A branch's dining tables in the admin; deleting an unused archived one is only here (D200). */
export const adminTablesProcedures = api.admin.tables.router({
  list: api.admin.tables.list
    .use(admin({ branch: ['update'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, ...query } }) => listTables(useDb(), context.actor.tenantId, branchIdOf(context.event), query, useTableQr(context.event))),

  create: api.admin.tables.create
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, branchId: _b, ...input } }) => createTableOnce(useDb(), context.actor, branchIdOf(context.event), input, context.idempotencyKey, useTableQr(context.event))),

  update: api.admin.tables.update
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => updateTable(useDb(), context.actor, branchIdOf(context.event), tableIdOf(context.event), input, useTableQr(context.event))),

  archive: api.admin.tables.archive
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => archiveTable(useDb(), context.actor, branchIdOf(context.event), tableIdOf(context.event), input, useTableQr(context.event))),

  restore: api.admin.tables.restore
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => restoreTable(useDb(), context.actor, branchIdOf(context.event), tableIdOf(context.event), input, useTableQr(context.event))),

  rotateQr: api.admin.tables.rotateQr
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(({ context, input: { slug: _s, branchId: _b, tableId: _t, ...input } }) => rotateTableQr(useDb(), context.actor, branchIdOf(context.event), tableIdOf(context.event), input, useTableQr(context.event))),

  delete: api.admin.tables.delete
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(async ({ context, input }) => {
      await deleteTable(useDb(), context.actor, branchIdOf(context.event), tableIdOf(context.event), input.query)
    }),
})

/**
 * Studio on this server (D324): its layouts, furniture looks and saved groups, else 404 as if they
 * didn't exist, before the cafe's access check. Only Studio and its Looks page use these procedures.
 */
function studioOn() {
  return api.middleware(async ({ context, next }) => {
    if (!useRuntimeConfig(context.event).public.studio) throw notFound('This page')
    return next()
  })
}

/** A branch's shop layout (D273) and its versions (ISS-027). */
export const adminLayoutProcedures = api.admin.layout.router({
  get: api.admin.layout.get
    .use(studioOn())
    .use(admin({ branch: ['update'] }))
    .handler(({ context }) => getLayout(useDb(), context.actor.tenantId, branchIdOf(context.event))),

  /** Its body may be up to `LAYOUT_MAX_BODY_BYTES` (server/orpc/handler.ts → `LARGE_BODIES`). */
  save: api.admin.layout.save
    .use(studioOn())
    .use(admin({ branch: ['update'] }))
    .use(unlockedBranch())
    .handler(({ context, input: { slug: _s, branchId: _b, ...input } }) => saveLayout(useDb(), context.actor, branchIdOf(context.event), input)),

  history: api.admin.layout.history
    .use(studioOn())
    .use(admin({ branch: ['update'] }))
    .handler(({ context }) => listLayoutHistory(useDb(), context.actor.tenantId, branchIdOf(context.event))),

  version: api.admin.layout.version
    .use(studioOn())
    .use(admin({ branch: ['update'] }))
    .handler(({ context, input }) => {
      const branchId = branchIdOf(context.event)
      const version = v.safeParse(layoutVersion, input.version)
      if (!version.success) throw apiError(404, ErrorCodes.NOT_FOUND, 'This version was not found.')
      return getLayoutSnapshot(useDb(), context.actor.tenantId, branchId, version.output)
    }),
})

/** The cafe's table looks (D273). */
export const adminLooksProcedures = api.admin.looks.router({
  list: api.admin.looks.list
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context }) => listLooks(useDb(), context.actor.tenantId)),

  create: api.admin.looks.create
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context, input: { slug: _s, ...input } }) => createLook(useDb(), context.actor, input)),

  update: api.admin.looks.update
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context, input: { slug: _s, lookId: _l, ...input } }) => updateLook(useDb(), context.actor, lookIdOf(context.event), input)),

  delete: api.admin.looks.delete
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(async ({ context, input }) => {
      await deleteLook(useDb(), context.actor, lookIdOf(context.event), input.query)
    }),
})

/** The cafe's chair and fixture looks (D273, step 3d). */
export const adminItemLooksProcedures = api.admin.itemLooks.router({
  list: api.admin.itemLooks.list
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context }) => listItemLooks(useDb(), context.actor.tenantId)),

  create: api.admin.itemLooks.create
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context, input: { slug: _s, ...input } }) => createItemLook(useDb(), context.actor, input)),

  update: api.admin.itemLooks.update
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context, input: { slug: _s, lookId: _l, ...input } }) => updateItemLook(useDb(), context.actor, lookIdOf(context.event), input)),

  delete: api.admin.itemLooks.delete
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(async ({ context, input }) => {
      await deleteItemLook(useDb(), context.actor, lookIdOf(context.event), input.query)
    }),
})

/** The cafe's saved groups (plan Phase 5, D284). */
export const adminLayoutGroupsProcedures = api.admin.layoutGroups.router({
  list: api.admin.layoutGroups.list
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context }) => listGroups(useDb(), context.actor.tenantId)),

  create: api.admin.layoutGroups.create
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(({ context, input: { slug: _s, ...input } }) => createGroup(useDb(), context.actor, input)),

  delete: api.admin.layoutGroups.delete
    .use(studioOn())
    .use(admin({ furniture: ['manage'] }))
    .handler(async ({ context, input }) => {
      await deleteGroup(useDb(), context.actor, readIdParam(context.event, 'groupId', 'This group'), input.query)
    }),
})
