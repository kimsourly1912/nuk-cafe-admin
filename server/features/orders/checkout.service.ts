import { isError } from 'h3'
import type { PlaceOrderInput } from '#shared/contracts/orders'
import { BRANCH_LOCKED } from '#shared/contracts/plans'
import type { Db } from '#server/utils/batch'
import { ErrorCodes } from '#server/utils/errors'
import { getOrderMenu } from '#server/features/menu'
import { resolveTableToken } from '#server/features/branches'
import { onlineOrdersOff, orderingClosed, orderNotOrderable, pricesChanged, tableUnavailable } from './orders.errors'
import { quoteOrder } from './quote.rules'

/** Reuse the same business checks initially and after an in-batch guard refuses checkout. */
export async function validateCheckout(db: Db, tenantId: string, input: PlaceOrderInput, now: Date) {
  const { menu, plan } = await getOrderMenu(db, tenantId, { branchId: input.branchId }, now, input.lines.map(line => line.itemId))
  const quote = quoteOrder(menu, input.lines)
  const problem = quote.problems[0]
  if (problem) throw (problem.code === BRANCH_LOCKED ? onlineOrdersOff : orderingClosed)(problem.message)
  if (!quote.orderable) throw orderNotOrderable()
  if (quote.totalMinor !== input.expectedTotalMinor) throw pricesChanged()
  const expectedUnitPrices = input.expectedUnitPricesMinor
  if (expectedUnitPrices && (
    expectedUnitPrices.length !== quote.lines.length
    || quote.lines.some((line, index) => line.unitPriceMinor !== expectedUnitPrices[index])
  )) throw pricesChanged()
  let table = null
  if (input.tableToken) {
    try {
      const found = await resolveTableToken(db, tenantId, input.tableToken)
      if (found.branch.id === menu.branch.id) table = found.table
    }
    catch (error) {
      // A failed lookup must remain retryable. Only a confirmed missing table is unavailable.
      if (!isError(error) || error.statusCode !== 404) throw error
      const data = error.data
      if (!data || typeof data !== 'object' || !('code' in data) || data.code !== ErrorCodes.NOT_FOUND) throw error
    }
    if (!table) throw tableUnavailable()
  }
  return { menu, plan, quote, table }
}

export class CheckoutChanged extends Error {}
