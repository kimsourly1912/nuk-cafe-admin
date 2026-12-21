import type { BakongConnectionTest, KhqrCheck, KhqrReceived } from '#shared/contracts/orders'
import type { Db } from '#server/utils/batch'
import { toIso } from '#server/utils/time'
import type { BranchActor } from '#server/features/identity'
import type { BakongClient, BakongTransaction } from './bakong'
import { receivedMinor } from './bakong'
import { getCounterOrder, recordCheckedKhqrPayment } from './counter.service'
import { hasRecordedReturn } from './khqr-recovery.repository'
import { openReviewCase, receivedByCafe } from './khqr-recovery.service'
import * as khqrRepo from './khqr.repository'
import type { ChargeRow } from './khqr.repository'
import { requireOrderCharge } from './khqr.service'
import { OrderErrorCodes } from './orders.errors'
import * as repo from './orders.repository'

/**
 * Checking a counter KHQR with Bakong (step 10.15b, D131). The counter asks every few seconds while
 * the QR is on screen; the server asks Bakong by the QR's MD5. Paid to the account the QR was made
 * for, in its currency and amount, the payment is recorded as the cashier who asked, exactly as if
 * they had pressed Confirm. Anything else records nothing and says why; Confirm stays as the
 * fallback (Bakong down, its token expired, or Bakong refusing a server outside Cambodia).
 */

/**
 * At most one question to Bakong per QR in this time (audit S5), however many counters show it or
 * how often they ask. Under the counter's 5 s round, so one counter alone is never held back.
 */
export const BAKONG_CHECK_GAP_MS = 4_000

const toReceived = (transaction: BakongTransaction): KhqrReceived => ({
  currency: transaction.currency,
  amount: transaction.amount,
  toAccountId: transaction.toAccountId,
})

const isOrderChanged = (error: unknown) =>
  (error as { data?: { code?: string } } | null)?.data?.code === OrderErrorCodes.ORDER_CHANGED

/** Whether Bakong's transaction is this QR's: our account, its currency, its amount (cents or riel). */
export function matchesCharge(charge: Pick<ChargeRow, 'accountId' | 'currency' | 'amount'>, transaction: BakongTransaction): boolean {
  const amount = receivedMinor(transaction.currency, transaction.amount)
  return transaction.toAccountId.trim().toLowerCase() === charge.accountId.toLowerCase()
    && transaction.currency.trim().toUpperCase() === charge.currency
    && amount === charge.amount
}

/**
 * Asks Bakong about one of this order's QRs (`payment: ['collect']`); `bakong` is null without a
 * token. A QR of another order or branch is refused like `pay` refuses it (`KHQR_CHARGE_INVALID`).
 */
export async function checkKhqrCharge(db: Db, actor: BranchActor, orderId: string, chargeId: string, bakong: BakongClient | null, fixedNow?: Date): Promise<KhqrCheck> {
  const now = fixedNow ?? new Date()
  const charge = await requireOrderCharge(db, actor, orderId, chargeId)
  const [payment] = await repo.paymentsOf(db, actor.tenantId, [orderId])
  // Recorded already (by an earlier check, or the cashier's Confirm naming this QR): nothing to ask.
  if (payment?.khqrChargeId === charge.id) return { status: 'paid', order: await getCounterOrder(db, actor, orderId) }
  if (!bakong) return { status: 'unavailable', problem: 'not_set_up' }
  // Another counter asked Bakong about this QR moments ago (or is asking now): don't ask again. Its
  // answer is recorded by then or soon; this counter asks again on its next round.
  if (!await khqrRepo.claimBakongCheck(db, actor.tenantId, charge.id, new Date(now.getTime() + BAKONG_CHECK_GAP_MS), now)) return { status: 'waiting' }

  const answer = await bakong.checkByMd5(charge.md5, fixedNow)
  if (answer.kind === 'not_found') return { status: 'waiting' }
  if (answer.kind === 'unavailable') {
    return answer.problem === 'rate_limited'
      ? { status: 'unavailable', problem: 'rate_limited', retryAt: toIso(answer.retryAt) }
      : { status: 'unavailable', problem: answer.problem }
  }

  const received = toReceived(answer.transaction)
  const amount = receivedMinor(received.currency, received.amount)
  if (amount === undefined) return { status: 'unavailable', problem: 'error' }
  const owned = { ...charge, tenantId: actor.tenantId }
  if (!matchesCharge(charge, answer.transaction)) {
    // Money on the cafe's account in another amount or currency: kept for the owner (D266).
    const currency = receivedByCafe(charge, answer.transaction)
    if (currency) await openReviewCase(db, owned, { reason: 'amount_mismatch', currency, amount, transaction: answer.transaction, by: actor.userId, at: now })
    return { status: 'mismatch', received }
  }

  const order = await repo.findOrder(db, actor.tenantId, orderId)
  if (order?.status === 'awaiting_payment') {
    try {
      return { status: 'paid', order: await recordCheckedKhqrPayment(db, actor, order, charge, answer.transaction.externalRef ?? answer.transaction.hash, now) }
    }
    catch (error) {
      // Another cashier's Confirm or check, or the expiry, got there first: say what it is now.
      if (!isOrderChanged(error)) throw error
    }
  }
  const [after] = await repo.paymentsOf(db, actor.tenantId, [orderId])
  const current = await getCounterOrder(db, actor, orderId)
  if (after?.khqrChargeId === charge.id) return { status: 'paid', order: current }
  // Paid on Bakong, but the order was paid another way or cancelled.
  // The case is written before the counter hears it (D266): a failed write is an error, never a
  // warning that only lives in a toast.
  await openReviewCase(db, owned, { reason: current.status === 'cancelled' ? 'order_cancelled' : 'paid_otherwise', currency: charge.currency, amount: charge.amount, transaction: answer.transaction, by: actor.userId, at: now })
  // A competing check may have opened the same case and an owner may already have resolved it.
  if (await hasRecordedReturn(db, actor.tenantId, charge.id)) return { status: 'refund_recorded', received, order: current }
  return { status: 'refund_needed', received, order: current }
}

/** A made-up MD5 Bakong can't know: "not found" means the token and this server are accepted. */
const PROBE_MD5 = '0'.repeat(32)

/** Payments → Test connection (`settings: ['manage']`): whether this server can ask Bakong. */
export async function testBakongConnection(bakong: BakongClient | null): Promise<BakongConnectionTest> {
  if (!bakong) return { status: 'unavailable', problem: 'not_set_up', detail: null }
  const answer = await bakong.checkByMd5(PROBE_MD5)
  if (answer.kind === 'unavailable') return { status: 'unavailable', problem: answer.problem, detail: answer.detail }
  return { status: 'connected' }
}
