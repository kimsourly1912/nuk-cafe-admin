// The app's own request limits (server/utils/rate-limit.ts), tried against stand-in limiters: each must refuse one address past its limit and leave other addresses alone.
import { addressOf, requests } from './requests.mjs'

export async function checkLimits(worker, seed) {
  const cafe = seed.cafes[0]
  const branch = cafe.branches[0]
  const lines = [{ itemId: cafe.items[0].itemId, variationId: cafe.items[0].variationIds[0], modifierIds: [], quantity: 1, note: null }]
  const tries = [
    { name: 'Quote', limit: 120, make: from => requests.quote(from, cafe.slug, branch.id, lines) },
    { name: 'Menu', limit: 600, make: from => requests.menu(from, cafe.slug, branch.id) },
    { name: 'Place order', limit: 20, make: from => requests.place(from, cafe.slug, { branchId: branch.id, lines, tableToken: null, expectedTotalMinor: 1, guestName: 'Load' }) },
  ]
  const results = []
  for (const [index, one] of tries.entries()) {
    const from = { address: addressOf(8_000_000 + index) }
    const sent = Math.ceil(one.limit * 1.25) + 2
    const answers = []
    while (answers.length < sent) answers.push(...await Promise.all(Array.from({ length: Math.min(10, sent - answers.length) }, () => worker.send(one.make(from)))))
    const refused = answers.filter(answer => answer.status === 429).length
    const other = await worker.send(one.make({ address: addressOf(8_100_000 + index) }))
    const failed = answers.filter(answer => answer.status >= 500).length
    results.push({ name: one.name, limit: one.limit, sent, refused, allowed: sent - refused, failed, otherAddress: other.status, ok: refused > 0 && other.status !== 429 && !failed })
  }
  return results
}
