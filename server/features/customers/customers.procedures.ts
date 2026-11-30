import type { ShopMe } from '#shared/contracts/account'
import { api, signedIn } from '#server/orpc/base'
import { ensureProfile } from '#server/features/customers'
import { workspacesOf } from '#server/features/identity'

/**
 * The customer site's session check (D97, D156): a guest, or the account with its profile at this
 * cafe (made on first visit) and the workspaces its menu links to.
 */
export const shopMeProcedures = api.shop.me.router({
  get: api.shop.me.get
    .use(signedIn())
    .handler(async ({ context }): Promise<ShopMe> => {
      const session = await getUserSession(context.event)
      if (context.actor.guest) return { guest: true, name: session!.user.name }
      const db = useDb()
      const profile = await ensureProfile(db, context.actor.tenantId, context.actor.userId)
      return {
        guest: false,
        name: session!.user.name,
        email: session!.user.email,
        emailVerified: session!.user.emailVerified,
        ...profile,
        workspaces: await workspacesOf(db, session!.user as Parameters<typeof workspacesOf>[1], context.actor.tenantId),
      }
    }),
})
