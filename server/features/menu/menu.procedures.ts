import { admin, api, branch, publicCafe } from '#server/orpc/base'
import { archiveCategory, archiveItem, countItems, createCategory, createItem, deleteCategory, deleteItem, getCategory, getItem, getPublicMenu, listCategories, listItems, listSoldOut, publishItem, reorderCategories, reorderItems, restoreCategory, restoreItem, setSoldOut, unpublishItem, updateCategory, updateItem } from '#server/features/menu'

/**
 * What a branch sells right now, for anyone (D65). Not cached: it reads the database every time,
 * so sold-out switches and edits show at once.
 */
export const publicMenuProcedures = api.public.menu.router({
  get: api.public.menu.get
    .use(publicCafe())
    .handler(({ context, input: { slug: _slug, ...query } }) => getPublicMenu(useDb(), context.tenant.id, query)),
})

/** Sold out at the branch (D64): reading it is the branch's menu, switching it `menu:setSoldOut`. */
export const counterSoldOutProcedures = api.counter.soldOut.router({
  list: api.counter.soldOut.list
    .use(branch({ menu: ['read'] }))
    .handler(({ context }) => listSoldOut(useDb(), context.actor)),

  set: api.counter.soldOut.set
    .use(branch({ menu: ['setSoldOut'] }))
    .handler(({ context, input: { slug: _s, branchId: _b, ...input } }) => setSoldOut(useDb(), context.actor, input)),
})

type Event = Parameters<typeof readIdParam>[0]
const categoryIdOf = (event: Event) => readIdParam(event, 'categoryId', 'This category')
const itemIdOf = (event: Event) => readIdParam(event, 'itemId', 'This menu item')

/** The menu's categories (D44, D55): `menu:read` to read, `menu:write` for every change. */
export const adminCategoriesProcedures = api.admin.categories.router({
  list: api.admin.categories.list
    .use(admin({ menu: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => listCategories(useDb(), context.actor.tenantId, query)),

  get: api.admin.categories.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getCategory(useDb(), context.actor.tenantId, categoryIdOf(context.event))),

  create: api.admin.categories.create
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => createCategory(useDb(), context.actor, input)),

  update: api.admin.categories.update
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, categoryId: _c, ...input } }) => updateCategory(useDb(), context.actor, categoryIdOf(context.event), input)),

  /** A top-level category takes its active sub-categories with it (D55). */
  archive: api.admin.categories.archive
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, categoryId: _c, ...input } }) => archiveCategory(useDb(), context.actor, categoryIdOf(context.event), input)),

  restore: api.admin.categories.restore
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, categoryId: _c, ...input } }) => restoreCategory(useDb(), context.actor, categoryIdOf(context.event), input)),

  reorder: api.admin.categories.reorder
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => reorderCategories(useDb(), context.actor, input)),

  /** Only an empty archived category nothing was sold under (D200). */
  delete: api.admin.categories.delete
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deleteCategory(useDb(), context.actor, categoryIdOf(context.event), input.query)
    }),
})

/** The menu's items (D44, D60): `menu:read`, `menu:write`, and `menu:publish` to put one on sale or take it off. */
export const adminItemsProcedures = api.admin.items.router({
  list: api.admin.items.list
    .use(admin({ menu: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => listItems(useDb(), context.actor.tenantId, query)),

  counts: api.admin.items.counts
    .use(admin({ menu: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => countItems(useDb(), context.actor.tenantId, query)),

  get: api.admin.items.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getItem(useDb(), context.actor.tenantId, itemIdOf(context.event))),

  create: api.admin.items.create
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => createItem(useDb(), context.actor, input)),

  update: api.admin.items.update
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, itemId: _i, ...input } }) => updateItem(useDb(), context.actor, itemIdOf(context.event), input)),

  publish: api.admin.items.publish
    .use(admin({ menu: ['publish'] }))
    .handler(({ context, input: { slug: _s, itemId: _i, ...input } }) => publishItem(useDb(), context.actor, itemIdOf(context.event), input)),

  unpublish: api.admin.items.unpublish
    .use(admin({ menu: ['publish'] }))
    .handler(({ context, input: { slug: _s, itemId: _i, ...input } }) => unpublishItem(useDb(), context.actor, itemIdOf(context.event), input)),

  archive: api.admin.items.archive
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, itemId: _i, ...input } }) => archiveItem(useDb(), context.actor, itemIdOf(context.event), input)),

  restore: api.admin.items.restore
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, itemId: _i, ...input } }) => restoreItem(useDb(), context.actor, itemIdOf(context.event), input)),

  reorder: api.admin.items.reorder
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input: { slug: _slug, ...input } }) => {
      await reorderItems(useDb(), context.actor, input)
    }),

  /** Only a draft or archived item with no history (D200). */
  delete: api.admin.items.delete
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deleteItem(useDb(), context.actor, itemIdOf(context.event), input.query)
    }),
})
