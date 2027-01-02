import type { CheckoutQuote, CheckoutQuoteInput } from '#shared/contracts/orders'
import type { Db } from '#server/utils/batch'
import { getOrderMenu } from '#server/features/menu'
import { stampBasis } from '#server/features/stamps'
import { quoteOrder, withFreeDrink } from './quote.rules'

/**
 * The checkout quote (step 6.1, D98): the branch's menu at `now`, then each line priced against
 * it. Reads only, so it's public: prices are public already, and placing the order (step 6.2)
 * prices it again for the signed-in customer. A free drink (D346) is priced the same way, never looked
 * up: who has one is the customer's, and placing checks it. An unknown or archived branch is 404.
 */
export async function getCheckoutQuote(db: Db, tenantId: string, input: CheckoutQuoteInput, now = new Date()): Promise<CheckoutQuote> {
  const { menu, plan } = await getOrderMenu(db, tenantId, { branchId: input.branchId }, now, input.lines.map(line => line.itemId))
  const quote = quoteOrder(menu, input.lines)
  if (input.useFreeDrink === undefined) return quote
  const { program } = await stampBasis(db, tenantId, now, plan)
  return withFreeDrink(quote, menu, program, input.useFreeDrink)
}
