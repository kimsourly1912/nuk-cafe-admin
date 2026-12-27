import { purgeDailyUsage } from '#server/features/platform'
import { drainMaintenance } from '#server/utils/maintenance'

/** Daily (nuxt.config.ts → nitro.scheduledTasks): removes customers' daily counts older than 35 days (D325). */
export default defineTask({
  meta: { name: 'platform:purge-usage', description: 'Remove daily order counts older than 35 days' },
  async run() {
    return runJob('platform:purge-usage', async () => {
      const db = useDb()
      const now = new Date()
      const removed = await drainMaintenance(limit => purgeDailyUsage(db, now, limit))
      if (removed) log('info', 'Old daily counts removed', { removed })
      return { result: { removed } }
    })
  },
})
