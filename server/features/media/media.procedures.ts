import { admin, api } from '#server/orpc/base'
import { photoForEdit } from '#server/features/media'

/** Menu photos (D158): the editor's read. Uploads and the private source stay file routes (D291 A4j). */
export const adminMediaProcedures = api.admin.media.router({
  photo: api.admin.media.photo
    .use(admin({ media: ['upload'] }))
    .handler(({ context }) => photoForEdit(useDb(), context.actor.tenantId, readIdParam(context.event, 'id', 'This photo'))),
})
