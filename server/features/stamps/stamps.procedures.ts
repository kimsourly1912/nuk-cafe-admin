import { admin, api, includes, publicCafe, signedIn } from '#server/orpc/base'
import { getCustomerStampCard, getStampCard, getStampOffer, updateStampCard } from '#server/features/stamps'

/** What the cafe offers, for a visitor without an account (D348). */
export const publicStampsProcedures = api.public.stamps.router({
  get: api.public.stamps.get
    .use(publicCafe())
    .handler(({ context }) => getStampOffer(useDb(), context.tenant.id)),
})

/** The signed-in customer's own card: the customer is the session's, never the input's. */
export const shopStampsProcedures = api.shop.stamps.router({
  get: api.shop.stamps.get
    .use(signedIn())
    .handler(({ context, input }) => getCustomerStampCard(useDb(), context.actor, input.orderId)),
})

/** The owner's page: who may change promotions may change the card, on a plan that includes it. */
export const adminStampsProcedures = api.admin.stamps.router({
  get: api.admin.stamps.get
    .use(admin({ menu: ['read'] }))
    .handler(({ context }) => getStampCard(useDb(), context.actor.tenantId)),

  update: api.admin.stamps.update
    .use(admin({ menu: ['write'] }))
    .use(includes('stampCard'))
    .handler(({ context, input: { slug: _slug, ...input } }) => updateStampCard(useDb(), context.actor, input)),
})
