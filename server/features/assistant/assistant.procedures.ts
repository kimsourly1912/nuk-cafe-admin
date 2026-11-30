import { admin, api } from '#server/orpc/base'
import { assistantOff, assistantSettingsFrom, assistantStatus } from '#server/features/assistant'

/**
 * The assistant on this server (D107): its settings in the context, else 404 as if it didn't exist,
 * before the cafe's access check (as `requireAssistant` did).
 */
function assistantOn() {
  return api.middleware(async ({ context, next }) => {
    const settings = assistantSettingsFrom(useRuntimeConfig(context.event).ai)
    if (!settings) throw assistantOff()
    return next({ context: { settings } })
  })
}

/** The help assistant (9.1, D109). The chat itself stays a file route: it answers the AI SDK's stream. */
export const adminAssistantProcedures = api.admin.assistant.router({
  /** On here, and today's use, so the admin app shows Ask only where it works. */
  status: api.admin.assistant.status
    .use(assistantOn())
    .use(admin({ assistant: ['use'] }))
    .handler(({ context }) => assistantStatus(useDb(), context.actor, context.settings)),
})
