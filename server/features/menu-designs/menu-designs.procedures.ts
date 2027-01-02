import type { H3Event } from 'h3'
import { admin, api, idempotencyKey } from '#server/orpc/base'
import { getPaperMenu } from '#server/features/menu'
import { notFound } from '#server/utils/errors'
import { copyDesign, createDesign, deleteDesign, getDesign, listDesigns, renameDesign, saveDesign } from '#server/features/menu-designs'

const designIdOf = (event: H3Event) => readIdParam(event, 'designId', 'This design')

/** Menu Studio on this server (D345), else 404 as if it didn't exist, before the cafe's access check. */
function menuStudioOn() {
  return api.middleware(async ({ context, next }) => {
    if (!useRuntimeConfig(context.event).public.menuStudio) throw notFound('This page')
    return next()
  })
}

/** Menu Studio (D345), for who may change promotions: `menu:read` to read, `menu:write` to change. Every plan has it. */
export const adminMenuDesignsProcedures = api.admin.menuDesigns.router({
  list: api.admin.menuDesigns.list
    .use(menuStudioOn())
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => listDesigns(useDb(), context.actor.tenantId)),

  menu: api.admin.menuDesigns.menu
    .use(menuStudioOn())
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getPaperMenu(useDb(), context.actor.tenantId)),

  get: api.admin.menuDesigns.get
    .use(menuStudioOn())
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getDesign(useDb(), context.actor.tenantId, designIdOf(context.event))),

  create: api.admin.menuDesigns.create
    .use(menuStudioOn())
    .use(admin({ menu: ['write'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _slug, ...input } }) => createDesign(useDb(), context.actor, input, context.idempotencyKey)),

  /** Its body may be up to `DESIGN_MAX_BODY_BYTES` (server/orpc/bridge.ts → `LARGE_BODIES`). */
  save: api.admin.menuDesigns.save
    .use(menuStudioOn())
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, designId: _d, ...input } }) => saveDesign(useDb(), context.actor, designIdOf(context.event), input)),

  rename: api.admin.menuDesigns.rename
    .use(menuStudioOn())
    .use(admin({ menu: ['write'] }))
    .handler(({ context, input: { slug: _s, designId: _d, ...input } }) => renameDesign(useDb(), context.actor, designIdOf(context.event), input)),

  copy: api.admin.menuDesigns.copy
    .use(menuStudioOn())
    .use(admin({ menu: ['write'] }))
    .use(idempotencyKey())
    .handler(({ context, input: { slug: _s, designId: _d, ...input } }) => copyDesign(useDb(), context.actor, designIdOf(context.event), input, context.idempotencyKey)),

  delete: api.admin.menuDesigns.delete
    .use(menuStudioOn())
    .use(admin({ menu: ['write'] }))
    .handler(async ({ context, input }) => {
      await deleteDesign(useDb(), context.actor, designIdOf(context.event), input.query)
    }),
})
