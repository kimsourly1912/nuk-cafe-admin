import { purgeExpiredChannelLinks } from '#server/features/marketing'
import { drainMaintenance } from '#server/utils/maintenance'

/**
 * Daily (nuxt.config.ts → nitro.scheduledTasks; N9): deletes channel `/connect` codes a day past
 * expiry that never connected, across cafes, so no cafe's Connect request does it for the others.
 */
export default defineTask({
  meta: { name: 'marketing:purge-links', description: 'Remove expired channel connect codes' },
  async run() {
    return runJob('marketing:purge-links', async () => {
      const removed = await drainMaintenance(limit => purgeExpiredChannelLinks(useDb(), new Date(), limit), { budgetMs: 2500 })
      if (removed) log('info', 'Expired channel connect codes removed', { removed })
      return { result: { removed } }
    })
  },
})
