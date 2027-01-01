import { isError } from 'h3'
import type { OrderLineInput } from '#shared/contracts/orders'
import { BRANCH_LOCKED } from '#shared/contracts/plans'
import type { Db } from '#server/utils/batch'
import { ErrorCodes } from '#server/utils/errors'
import { getOrderMenu } from '#server/features/menu'
import { branchLocked, findActiveTable, resolveTableToken } from '#server/features/branches'
import { counterTableUnavailable, onlineOrdersOff, orderingClosed, orderNotOrderable, pricesChanged, tableUnavailable } from './orders.errors'
import { quoteOrder } from './quote.rules'

/** What is checked and priced, whoever makes the order. */
interface CheckoutBasis {
  branchId: string
  lines: OrderLineInput[]
  expectedTotalMinor: number
  expectedUnitPricesMinor?: number[]
}

/** A customer names their table by its QR's token, staff by its id (D339). */
export type CheckoutRequest = CheckoutBasis & (
  | { channel: 'online', tableToken: string | null }
  | { channel: 'counter', tableId: string | null }
)

async function scannedTable(db: Db, tenantId: string, branchId: string, token: string) {
  try {
    const found = await resolveTableToken(db, tenantId, token)
    if (found.branch.id === branchId) return found.table
  }
  catch (error) {
    // A failed lookup must remain retryable. Only a confirmed missing table is unavailable.
    if (!isError(error) || error.statusCode !== 404) throw error
    const data = error.data
    if (!data || typeof data !== 'object' || !('code' in data) || data.code !== ErrorCodes.NOT_FOUND) throw error
  }
  throw tableUnavailable()
}

async function chosenTable(db: Db, tenantId: string, branchId: string, tableId: string) {
  const table = await findActiveTable(db, tenantId, branchId, tableId)
  if (!table) throw counterTableUnavailable()
  return table
}

/** Reuse the same business checks initially and after an in-batch guard refuses checkout. */
export async function validateCheckout(db: Db, tenantId: string, input: CheckoutRequest, now: Date) {
  const { menu, plan } = await getOrderMenu(db, tenantId, { branchId: input.branchId }, now, input.lines.map(line => line.itemId))
  const quote = quoteOrder(menu, input.lines, input.channel)
  const problem = quote.problems[0]
  if (problem?.code === BRANCH_LOCKED) throw input.channel === 'counter' ? branchLocked() : onlineOrdersOff(problem.message)
  if (problem) throw orderingClosed(problem.message)
  if (!quote.orderable) throw orderNotOrderable()
  if (quote.totalMinor !== input.expectedTotalMinor) throw pricesChanged()
  const expectedUnitPrices = input.expectedUnitPricesMinor
  if (expectedUnitPrices && (
    expectedUnitPrices.length !== quote.lines.length
    || quote.lines.some((line, index) => line.unitPriceMinor !== expectedUnitPrices[index])
  )) throw pricesChanged()
  let table: { id: string, label: string } | null = null
  if (input.channel === 'online' && input.tableToken) table = await scannedTable(db, tenantId, menu.branch.id, input.tableToken)
  if (input.channel === 'counter' && input.tableId) table = await chosenTable(db, tenantId, menu.branch.id, input.tableId)
  return { menu, plan, quote, table }
}

export class CheckoutChanged extends Error {}
