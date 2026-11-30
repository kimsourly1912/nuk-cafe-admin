import { api, branch, publicCafe } from '#server/orpc/base'
import { getPublicMenu, listSoldOut, setSoldOut } from '#server/features/menu'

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
