import type { Db } from '#server/utils/batch'
import { runBatch } from '#server/utils/batch'
import { endGuestSessionsStatement, guestSessionGuard, orderOwnerGuard } from '#server/features/identity'
import type { GuestProof } from '#server/features/identity'
import { auditStatement, GUEST_LINK_ACTION, joinUsageStatements } from '#server/features/platform'
import { guestOrdersGone } from './orders.errors'
import * as repo from './orders.repository'

/**
 * A guest's orders and the account that signs in after them (D156, D317). Nothing moves by itself:
 * the customer site asks, and only the person holding the guest's session can say yes.
 */

export interface AddGuestOrders {
  accountId: string
  guest: GuestProof
  requestId?: string
  now?: Date
}

/** How many orders the guest has, in every cafe: a guest is a person's, not a cafe's. */
export function countGuestOrders(db: Db, guestId: string): Promise<number> {
  return repo.countOrdersOf(db, guestId)
}

/**
 * The account said yes: the guest's orders, in every cafe, become its own, and the guest's sessions
 * end. One batch, which checks again that the guest session is live and the account may order, so
 * a second yes, or one while either is being ended or deleted, moves nothing. The history entry
 * is what an order still being placed reads (`guestBuyer`): it follows, whichever commits first.
 * The guest's daily counts are added to the account's (D325).
 */
export async function addGuestOrders(db: Db, input: AddGuestOrders): Promise<number> {
  const { accountId, guest, requestId, now = new Date() } = input
  const results = await runBatch(db, [
    guestSessionGuard(db, guest, now),
    orderOwnerGuard(db, accountId),
    auditStatement(db, { userId: accountId, tenantId: null, requestId }, { action: GUEST_LINK_ACTION, targetType: 'user', targetId: guest.guestId }),
    repo.moveOrdersStatement(db, guest.guestId, accountId),
    endGuestSessionsStatement(db, guest.guestId),
    ...joinUsageStatements(db, guest.guestId, accountId),
  ], guestOrdersGone)
  return (results[3] as { id: string }[]).length
}
