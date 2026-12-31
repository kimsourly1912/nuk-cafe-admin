import { IMAGE_UPLOAD_MAX_BYTES } from '#shared/contracts/media'
import { uploadImage } from '#server/features/media'
import { requirePlanFeature } from '#server/features/plans'

/**
 * Uploads an image (multipart, field `file`): JPEG, PNG or WebP up to 5 MB, checked by its bytes. A
 * poster also sends `small`, its WebP copy for lists (at most 480 px, D310); only a promotion has a
 * poster, so that needs a plan with promotions (D328).
 * 201 with the asset; it stays temporary until a record uses it, and is deleted after 24 hours if
 * none does.
 */
export default defineEventHandler(async (event) => {
  const actor = await requirePermission(event, { media: ['upload'] })
  const parts = await readLimitedMultipart(event, IMAGE_UPLOAD_MAX_BYTES)
  const file = (name: string) => {
    const part = parts.find(p => p.name === name && p.filename)
    return part && { type: part.type ?? '', data: new Uint8Array(part.data) }
  }
  const small = file('small')
  if (small) await requirePlanFeature(useDb(), actor.tenantId, 'promotions')
  const asset = await uploadImage(useDb(), blob, actor, file('file'), small)
  setResponseStatus(event, 201)
  return asset
})
