import { admin, api } from '#server/orpc/base'
import { getSampleDataState, loadSampleBranch, loadSampleMenuStep, resetSampleMenu, sampleDataOff } from '#server/features/sample-data'

/**
 * Sample data on this server (D94): the environment's name in the context, else 404 as if the
 * endpoints didn't exist, before the cafe's access check (as `requireSampleData` did).
 */
function sampleDataOn() {
  return api.middleware(async ({ context, next }) => {
    const { sampleData } = useRuntimeConfig(context.event).public
    if (!sampleData.enabled) throw sampleDataOff()
    return next({ context: { environment: sampleData.environment || 'Test' } })
  })
}

/** Realistic test data, loaded from the admin where the environment turns it on (D94), by whoever holds everything loading touches. */
export const adminSampleDataProcedures = api.admin.sampleData.router({
  get: api.admin.sampleData.get
    .use(sampleDataOn())
    .use(admin({ menu: ['write', 'publish'], branch: ['update'], settings: ['manage'] }))
    .handler(({ context }) => getSampleDataState(useDb(), context.actor.tenantId, context.environment)),

  loadMenu: api.admin.sampleData.loadMenu
    .use(sampleDataOn())
    .use(admin({ menu: ['write', 'publish'], branch: ['update'], settings: ['manage'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => loadSampleMenuStep(useDb(), context.actor, input, context.environment)),

  loadBranch: api.admin.sampleData.loadBranch
    .use(sampleDataOn())
    .use(admin({ menu: ['write', 'publish'], branch: ['update'], settings: ['manage'] }))
    .handler(({ context, input: { slug: _slug, ...input } }) => loadSampleBranch(useDb(), context.actor, input, useTableQr(context.event), context.environment)),

  /** The body only says `{ confirm: 'RESET' }`. */
  reset: api.admin.sampleData.reset
    .use(sampleDataOn())
    .use(admin({ menu: ['write', 'publish'], branch: ['update'], settings: ['manage'] }))
    .handler(({ context }) => resetSampleMenu(useDb(), context.actor, blob, context.environment)),
})
