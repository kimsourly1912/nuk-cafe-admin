import { admin, api, branch, idempotencyKey, includes, publicCafe, telegram } from '#server/orpc/base'
import { createPosts, deliverDuePosts, listPosts } from '#server/features/marketing'
import { promotionResults } from '#server/features/orders'
import { addModifier, addOptionValue, archiveAvailabilityRule, archiveCategory, archiveItem, archiveModifier, archiveModifierGroup, archiveOptionSet, archiveOptionValue, countItems, createAvailabilityRule, createCategory, createItemOnce, createModifierGroup, createOptionSet, createPromotion, deleteAvailabilityRule, deletePromotion, endPromotion, getAvailabilityRule, getPromotion, listAvailabilityRules, listPromotions, publishPromotion, restoreAvailabilityRule, updateAvailabilityRule, updatePromotion, deleteCategory, deleteItem, deleteModifier, deleteModifierGroup, deleteOptionSet, deleteOptionValue, getCategory, getItem, getModifierGroup, getOptionSet, getPublicMenu, hasItemOnMenu, listCategories, listItems, listModifierGroups, listOptionSets, listSoldOut, publishItem, renameOptionSet, renameOptionValue, reorderCategories, reorderItems, reorderModifiers, reorderOptionValues, restoreCategory, restoreItem, restoreModifier, restoreModifierGroup, restoreOptionSet, restoreOptionValue, setSoldOut, unpublishItem, updateCategory, updateItem, updateModifier, updateModifierGroup } from '#server/features/menu'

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
const setIdOf = (event: Event) => readIdParam(event, 'setId', 'This option set')
const valueIdOf = (event: Event) => readIdParam(event, 'valueId', 'This option value')
const groupIdOf = (event: Event) => readIdParam(event, 'groupId', 'This add-on group')
const modifierIdOf = (event: Event) => readIdParam(event, 'modifierId', 'This add-on')
const ruleIdOf = (event: Event) => readIdParam(event, 'ruleId', 'This availability rule')
const promotionIdOf = (event: Event) => readIdParam(event, 'promotionId', 'This promotion')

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

  onMenu: api.admin.items.onMenu
    .use(admin({ menu: ['read'] }))
    .handler(async ({ context }) => ({ any: await hasItemOnMenu(useDb(), context.actor.tenantId) })),

  get: api.admin.items.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getItem(useDb(), context.actor.tenantId, itemIdOf(context.event))),

  create: api.admin.items.create
    .use(admin({ menu: ['write'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _slug, ...input } }) => createItemOnce(useDb(), context.actor, input, context.idempotencyKey)),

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

/**
 * The Options library (D44, D58): `menu:read` to read, `menu:write` for every change. A change to
 * a set or one of its values answers the whole set at its new version.
 */
export const adminOptionSetsProcedures = api.admin.optionSets.router({
  list: api.admin.optionSets.list
    .use(admin({ menu: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => listOptionSets(useDb(), context.actor.tenantId, query)),

  get: api.admin.optionSets.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getOptionSet(useDb(), context.actor.tenantId, setIdOf(context.event))),

  create: api.admin.optionSets.create
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => createOptionSet(useDb(), context.actor, input)),

  rename: api.admin.optionSets.rename
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, setId: _i, ...input } }) => renameOptionSet(useDb(), context.actor, setIdOf(context.event), input)),

  archive: api.admin.optionSets.archive
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, setId: _i, ...input } }) => archiveOptionSet(useDb(), context.actor, setIdOf(context.event), input)),

  restore: api.admin.optionSets.restore
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, setId: _i, ...input } }) => restoreOptionSet(useDb(), context.actor, setIdOf(context.event), input)),

  delete: api.admin.optionSets.delete
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deleteOptionSet(useDb(), context.actor, setIdOf(context.event), input.query)
    }),

  values: {
    add: api.admin.optionSets.values.add
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, setId: _i, ...input } }) => addOptionValue(useDb(), context.actor, setIdOf(context.event), input)),

    rename: api.admin.optionSets.values.rename
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, setId: _i, valueId: _v, ...input } }) => renameOptionValue(useDb(), context.actor, setIdOf(context.event), valueIdOf(context.event), input)),

    archive: api.admin.optionSets.values.archive
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, setId: _i, valueId: _v, ...input } }) => archiveOptionValue(useDb(), context.actor, setIdOf(context.event), valueIdOf(context.event), input)),

    restore: api.admin.optionSets.values.restore
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, setId: _i, valueId: _v, ...input } }) => restoreOptionValue(useDb(), context.actor, setIdOf(context.event), valueIdOf(context.event), input)),

    reorder: api.admin.optionSets.values.reorder
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, setId: _i, ...input } }) => reorderOptionValues(useDb(), context.actor, setIdOf(context.event), input)),

    /** Answers the set at its new version (200). */
    delete: api.admin.optionSets.values.delete
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input }) => deleteOptionValue(useDb(), context.actor, setIdOf(context.event), valueIdOf(context.event), input.query)),
  },
})

/**
 * The Add-ons library (D44, D59): `menu:read` to read, `menu:write` for every change. A change to a
 * group or one of its add-ons answers the whole group at its new version.
 */
export const adminModifierGroupsProcedures = api.admin.modifierGroups.router({
  list: api.admin.modifierGroups.list
    .use(admin({ menu: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => listModifierGroups(useDb(), context.actor.tenantId, query)),

  get: api.admin.modifierGroups.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getModifierGroup(useDb(), context.actor.tenantId, groupIdOf(context.event))),

  create: api.admin.modifierGroups.create
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => createModifierGroup(useDb(), context.actor, input)),

  update: api.admin.modifierGroups.update
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, groupId: _g, ...input } }) => updateModifierGroup(useDb(), context.actor, groupIdOf(context.event), input)),

  archive: api.admin.modifierGroups.archive
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, groupId: _g, ...input } }) => archiveModifierGroup(useDb(), context.actor, groupIdOf(context.event), input)),

  restore: api.admin.modifierGroups.restore
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, groupId: _g, ...input } }) => restoreModifierGroup(useDb(), context.actor, groupIdOf(context.event), input)),

  delete: api.admin.modifierGroups.delete
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deleteModifierGroup(useDb(), context.actor, groupIdOf(context.event), input.query)
    }),

  modifiers: {
    add: api.admin.modifierGroups.modifiers.add
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, groupId: _g, ...input } }) => addModifier(useDb(), context.actor, groupIdOf(context.event), input)),

    update: api.admin.modifierGroups.modifiers.update
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, groupId: _g, modifierId: _m, ...input } }) => updateModifier(useDb(), context.actor, groupIdOf(context.event), modifierIdOf(context.event), input)),

    archive: api.admin.modifierGroups.modifiers.archive
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, groupId: _g, modifierId: _m, ...input } }) => archiveModifier(useDb(), context.actor, groupIdOf(context.event), modifierIdOf(context.event), input)),

    restore: api.admin.modifierGroups.modifiers.restore
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, groupId: _g, modifierId: _m, ...input } }) => restoreModifier(useDb(), context.actor, groupIdOf(context.event), modifierIdOf(context.event), input)),

    reorder: api.admin.modifierGroups.modifiers.reorder
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input: { slug: _s, groupId: _g, ...input } }) => reorderModifiers(useDb(), context.actor, groupIdOf(context.event), input)),

    /** Answers the group at its new version (200). */
    delete: api.admin.modifierGroups.modifiers.delete
      .use(admin({ menu: ['write'] }))
      .handler(({ context, input }) => deleteModifier(useDb(), context.actor, groupIdOf(context.event), modifierIdOf(context.event), input.query)),
  },
})

/** When items and categories are sold (D63): `menu:read` to read, `menu:write` for every change. */
export const adminAvailabilityRulesProcedures = api.admin.availabilityRules.router({
  list: api.admin.availabilityRules.list
    .use(admin({ menu: ['read'] }))
    .handler(({ context, input: { slug: _slug, ...query } }) => listAvailabilityRules(useDb(), context.actor.tenantId, query)),

  get: api.admin.availabilityRules.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getAvailabilityRule(useDb(), context.actor.tenantId, ruleIdOf(context.event))),

  create: api.admin.availabilityRules.create
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => createAvailabilityRule(useDb(), context.actor, input)),

  update: api.admin.availabilityRules.update
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, ruleId: _r, ...input } }) => updateAvailabilityRule(useDb(), context.actor, ruleIdOf(context.event), input)),

  archive: api.admin.availabilityRules.archive
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, ruleId: _r, ...input } }) => archiveAvailabilityRule(useDb(), context.actor, ruleIdOf(context.event), input)),

  restore: api.admin.availabilityRules.restore
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, ruleId: _r, ...input } }) => restoreAvailabilityRule(useDb(), context.actor, ruleIdOf(context.event), input)),

  delete: api.admin.availabilityRules.delete
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deleteAvailabilityRule(useDb(), context.actor, ruleIdOf(context.event), input.query)
    }),
})

/** Promotions (M1, D163) and their channel posts (M2a, D164): `menu:read` to read, `menu:write` to change or post. */
export const adminPromotionsProcedures = api.admin.promotions.router({
  list: api.admin.promotions.list
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => listPromotions(useDb(), context.actor.tenantId)),

  get: api.admin.promotions.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getPromotion(useDb(), context.actor.tenantId, promotionIdOf(context.event))),

  create: api.admin.promotions.create
    .use(admin({ menu: ['write'] }))
    .use(includes('promotions'))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _slug, ...input } }) => createPromotion(useDb(), context.actor, input, context.idempotencyKey)),

  update: api.admin.promotions.update
    .use(admin({ menu: ['write'] }))
    .use(includes('promotions'))
    .handler(({ context, input: { slug: _s, promotionId: _p, ...input } }) => updatePromotion(useDb(), context.actor, promotionIdOf(context.event), input)),

  publish: api.admin.promotions.publish
    .use(admin({ menu: ['write'] }))
    .use(includes('promotions'))
    .handler(({ context, input: { slug: _s, promotionId: _p, ...input } }) => publishPromotion(useDb(), context.actor, promotionIdOf(context.event), input)),

  end: api.admin.promotions.end
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, promotionId: _p, ...input } }) => endPromotion(useDb(), context.actor, promotionIdOf(context.event), input)),

  delete: api.admin.promotions.delete
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deletePromotion(useDb(), context.actor, promotionIdOf(context.event), input.query)
    }),

  /** Another cafe's promotion is 404, like a missing one: read it first. */
  results: api.admin.promotions.results
    .use(admin({ menu: ['read'] }))
    .use(includes('promotions'))
    .handler(async ({ context }) => {
      const id = promotionIdOf(context.event)
      await getPromotion(useDb(), context.actor.tenantId, id)
      return promotionResults(useDb(), context.actor.tenantId, id)
    }),

  posts: {
    list: api.admin.promotions.posts.list
      .use(admin({ menu: ['read'] }))
      .handler(({ context }) => listPosts(useDb(), context.actor.tenantId, promotionIdOf(context.event))),

    /**
     * One post per channel (M2a, D164), after the permission: Telegram on this server, then the key.
     * Posted now: sent before answering, so the answer says whether each went out.
     */
    create: api.admin.promotions.posts.create
      .use(admin({ menu: ['write'] }))
      .use(includes('promotions'))
      .use(telegram())
      .use(idempotencyKey())
      .handler(async ({ context, input: { slug: _s, promotionId: _p, ...input } }) => {
        const db = useDb()
        const promotionId = promotionIdOf(context.event)
        const posts = await createPosts(db, context.actor, promotionId, input, context.idempotencyKey, requestCafeUrl(context.event))
        if (input.at) return posts
        await deliverDuePosts(db, context.telegram.api, readStoredObject, new Date(), { ids: posts.map(post => post.id) })
        const ids = new Set(posts.map(post => post.id))
        return (await listPosts(db, context.actor.tenantId, promotionId)).filter(post => ids.has(post.id))
      }),
  },
})
