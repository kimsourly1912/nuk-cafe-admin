import type { CreateKhqrInput, KhqrCharge, KhqrSettings, KhqrSettingsInput } from '#shared/contracts/orders'
import { KHQR_LIFETIME_MINUTES, toRiel } from '#shared/contracts/orders'
import type { Db } from '#server/utils/batch'
import { requireOneChange, runBatch } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { findBranchClock } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { auditStatement } from '#server/features/platform'
import { buildKhqr, KHQR_LIMITS } from './khqr'
import { paymentClock } from './checkout.repository'
import { firstRecoveryCheck } from './khqr-recovery.service'
import * as khqrRepo from './khqr.repository'
import { khqrChargeInvalid, khqrGenerationChanged, khqrNotSetUp, khqrSettingsChanged, noExchangeRate, nothingToPay, orderChanged, orderNotFound, paymentExpired } from './orders.errors'
import * as repo from './orders.repository'

/**
 * KHQR at the counter (step 10.15, D130): an admin sets the Bakong account that receives the money;
 * the counter shows a QR made for one order, holding its total, its number and an expiry; the
 * cashier confirms once the money shows in the bank app (10.15b checks with Bakong instead). The
 * money goes straight from the customer's bank to that account: nothing here holds or moves it.
 */

const tokenInfo = (row: khqrRepo.BakongTokenRow | undefined) => row
  ? { version: row.version, expiresAt: row.expiresAt ? toIso(row.expiresAt) : null, setAt: toIso(row.updatedAt), setBy: { name: row.updatedByName } }
  : null

const toSettings = (row: khqrRepo.KhqrSettingsRow | undefined, token: khqrRepo.BakongTokenRow | undefined, tokenStorage: boolean): KhqrSettings => {
  const check = { automaticCheck: Boolean(token), token: tokenInfo(token), tokenStorage }
  return row
    ? {
        version: row.version,
        enabled: row.enabled,
        accountId: row.accountId,
        merchantName: row.merchantName,
        merchantCity: row.merchantCity,
        currencies: row.currencies,
        updatedAt: toIso(row.updatedAt),
        updatedBy: { name: row.updatedByName },
        ...check,
      }
    : { version: 0, enabled: false, accountId: null, merchantName: null, merchantCity: null, currencies: [], updatedAt: null, updatedBy: null, ...check }
}

/**
 * The settings, with the cafe's Bakong token as Payments shows it (never the token, D148).
 * `tokenStorage`: whether this server can store one (its encryption key is set).
 */
export async function getKhqrSettings(db: Db, tenantId: string, tokenStorage = false): Promise<KhqrSettings> {
  const [settings, token] = await Promise.all([khqrRepo.findSettings(db, tenantId), khqrRepo.findBakongToken(db, tenantId)])
  return toSettings(settings, token, tokenStorage)
}

/** Saves the account and what customers see (`settings: ['manage']`), from the version the page read; audited. */
export async function saveKhqrSettings(db: Db, actor: Actor, input: KhqrSettingsInput, now = new Date(), tokenStorage = false): Promise<KhqrSettings> {
  const before = await khqrRepo.findSettings(db, actor.tenantId)
  if ((before?.version ?? 0) !== input.version) throw khqrSettingsChanged()
  const { version, ...rest } = input
  const values = { ...rest, updatedBy: actor.userId, updatedAt: now }
  await runBatch(db, [
    version === 0 ? khqrRepo.insertSettingsStatement(db, actor.tenantId, values) : khqrRepo.updateSettingsStatement(db, actor.tenantId, version, values),
    requireOneChange(db),
    auditStatement(db, actor, {
      action: 'orders.khqr_settings.save',
      targetType: 'khqr_settings',
      metadata: { from: before ? { enabled: before.enabled, accountId: before.accountId, merchantName: before.merchantName, merchantCity: before.merchantCity, currencies: before.currencies } : null, to: rest },
    }),
  ], khqrSettingsChanged)
  return getKhqrSettings(db, actor.tenantId, tokenStorage)
}

const toCharge = (row: khqrRepo.ChargeRow): KhqrCharge => ({
  id: row.id,
  currency: row.currency,
  amount: row.amount,
  khrPerUsd: row.khrPerUsd,
  qr: row.qr,
  billNumber: row.billNumber,
  merchantName: row.merchantName,
  createdAt: toIso(row.createdAt),
  expiresAt: toIso(row.expiresAt),
})

/** A QR answered again only while it still has this long to go: less, and a new one is made. */
const MIN_REMAINING_MS = 60_000

/**
 * The QR for an unpaid order in a currency (`payment: ['collect']`): the open one if it still has a
 * minute to go and the account hasn't changed since, otherwise a new one, working 15 minutes or
 * until the order's time to pay is over. Riel at the current rate, rounded up to ៛100 as cash riel.
 * Two cashiers at once may make two: both are this order's, and either can be paid.
 */
export async function createKhqrCharge(db: Db, actor: BranchActor, orderId: string, input: CreateKhqrInput, now?: Date): Promise<KhqrCharge> {
  const clock = await paymentClock(db, now)
  now = clock.at
  const settingsGuard = await khqrRepo.captureSettingsGuard(db, actor.tenantId)
  const rateGuard = input.currency === 'KHR' ? await repo.captureExchangeRateGuard(db, actor.tenantId, clock.now) : undefined
  const order = await repo.findOrder(db, actor.tenantId, orderId)
  if (!order || order.branchId !== actor.branchId) throw orderNotFound()
  if (order.status !== 'awaiting_payment') throw orderChanged(order.pickupNumber, order.status)
  if (order.paymentDueAt.getTime() <= now.getTime()) throw paymentExpired()

  const settings = await khqrRepo.findSettings(db, actor.tenantId)
  if (!settings?.enabled) throw khqrNotSetUp()
  if (!settings.currencies.includes(input.currency)) throw khqrNotSetUp(input.currency)

  const open = await khqrRepo.findOpenCharge(db, actor.tenantId, orderId, input.currency, new Date(now.getTime() + MIN_REMAINING_MS))
  const guards = [settingsGuard.guard, ...(rateGuard ? [rateGuard.guard] : []), repo.requirePayableOrder(db, actor.tenantId, actor.branchId, orderId, order.version, clock.now)]
  const changed = () => khqrGenerationChanged(order.pickupNumber)
  if (open && open.accountId === settings.accountId && open.merchantName === settings.merchantName) {
    await runBatch(db, [...guards, khqrRepo.requireLiveCharge(db, actor.tenantId, open.id, clock.now, MIN_REMAINING_MS)], changed)
    return toCharge(open)
  }

  let amount = order.totalMinor
  let khrPerUsd: number | null = null
  if (input.currency === 'KHR') {
    const rate = await repo.currentRate(db, actor.tenantId, await clock.readNow())
    if (!rate) throw noExchangeRate()
    khrPerUsd = rate.perUsd
    amount = toRiel(order.totalMinor, rate.perUsd)
  }
  if (amount === 0) throw nothingToPay()

  const branch = await findBranchClock(db, actor.tenantId, actor.branchId)
  const billNumber = `Order ${String(order.pickupNumber).padStart(3, '0')}`
  const expiresAt = new Date(Math.min(now.getTime() + KHQR_LIFETIME_MINUTES * 60_000, order.paymentDueAt.getTime()))
  const { qr, md5 } = buildKhqr({
    accountId: settings.accountId,
    merchantName: settings.merchantName,
    merchantCity: settings.merchantCity,
    currency: input.currency,
    amount,
    billNumber,
    storeLabel: (branch?.name ?? settings.merchantName).replace(/[^\x20-\x7E]/g, '').trim().slice(0, KHQR_LIMITS.storeLabel) || settings.merchantName,
    createdAt: now,
    expiresAt,
  })
  const charge: khqrRepo.NewCharge = {
    id: newId(),
    tenantId: actor.tenantId,
    orderId,
    branchId: actor.branchId,
    currency: input.currency,
    amount,
    khrPerUsd,
    accountId: settings.accountId,
    merchantName: settings.merchantName,
    qr,
    md5,
    billNumber,
    createdAt: now,
    expiresAt,
    createdBy: actor.userId,
    // The server keeps checking it with Bakong after the counter stops (D266).
    recoveryNextAt: firstRecoveryCheck(now),
  }
  await runBatch(db, [khqrRepo.insertChargeStatement(db, charge), ...guards], changed)
  const { tenantId: _, createdBy: __, recoveryNextAt: ___, ...row } = charge
  return toCharge(row)
}

/**
 * The QR a KHQR payment names must be this order's, made in this branch. Its expiry doesn't block
 * the cashier: the customer may have paid at the last second, and the cashier only confirms money
 * they see arrive.
 */
export async function requireOrderCharge(db: Db, actor: BranchActor, orderId: string, chargeId: string): Promise<khqrRepo.ChargeRow> {
  const charge = await khqrRepo.findCharge(db, actor.tenantId, chargeId)
  if (!charge || charge.orderId !== orderId || charge.branchId !== actor.branchId) throw khqrChargeInvalid()
  return charge
}
