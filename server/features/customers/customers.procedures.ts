import type { ShopMe } from '#shared/contracts/account'
import { api, signedIn } from '#server/orpc/base'
import { ensureProfile, hasProfile } from '#server/features/customers'
import { hasPasswordAccount, tenantSuspended, workspacesOf } from '#server/features/identity'
import { countGuestOrders } from '#server/features/orders'

/**
 * The customer site's session check (D97, D156): a guest, or the account with its profile at this
 * cafe (made on first visit), the workspaces its menu links to, whether it has a password, and the guest orders to ask about.
 */
export const shopMeProcedures = api.shop.me.router({
  get: api.shop.me.get
    .use(signedIn())
    .handler(async ({ context }): Promise<ShopMe> => {
      const session = await getUserSession(context.event)
      if (context.actor.guest) return { guest: true, name: session!.user.name }
      const db = useDb()
      const guest = await guestProofOf(context.event)
      const guestOrders = guest ? await countGuestOrders(db, guest.guestId) : null
      // A paused cafe takes no new customers: only who has a profile here, or guest orders to bring along.
      if ((await requireTenant(context.event)).paused && !guestOrders && !await hasProfile(db, context.actor.tenantId, context.actor.userId)) throw tenantSuspended()
      const profile = await ensureProfile(db, context.actor.tenantId, context.actor.userId)
      return {
        guest: false,
        name: session!.user.name,
        email: session!.user.email,
        emailVerified: session!.user.emailVerified,
        ...profile,
        workspaces: await workspacesOf(db, session!.user as Parameters<typeof workspacesOf>[1], context.actor.tenantId),
        hasPassword: await hasPasswordAccount(db, context.actor.userId),
        guestOrders,
      }
    }),
})
