import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, idSchema, nameSchema, pathIdParam, versionSchema } from './common'
import type { Workspace } from './account'
import { WORKSPACES } from './account'

/**
 * A cafe's profile (step T2b, D143): its name and logo, shown on its menu, admin and counter.
 * `GET /api/cafes/{slug}` reads it from anywhere (the account pages have no cafe in their address,
 * the menu renders on the server); `/api/c/<slug>/admin/cafe` is the owner's settings page.
 */

export const CAFE_NAME_MAX = 80

export const cafeProfileSchema = v.object({
  slug: v.string(),
  name: v.string(),
  /** `/media/…`, or `null` without a logo (the app shows its coffee icon). */
  logoUrl: v.nullable(v.string()),
  /** A paused cafe still has a profile: its pages say it's paused, by name. */
  status: v.picklist(['active', 'suspended']),
})
export type CafeProfile = v.InferOutput<typeof cafeProfileSchema>

/** The owner's view: the profile plus what a save needs. */
export const cafeSettingsSchema = v.object({
  ...cafeProfileSchema.entries,
  logoAssetId: v.nullable(v.string()),
  /** Send it back with the save (409 when someone changed the cafe meanwhile). */
  version: v.number(),
})
export type CafeSettings = v.InferOutput<typeof cafeSettingsSchema>

/** `PATCH /api/c/<slug>/admin/cafe`: the name, and the logo (an upload's id, or `null` for none). */
export const updateCafeSchema = v.object({
  version: versionSchema,
  name: nameSchema(CAFE_NAME_MAX),
  logoAssetId: v.nullable(idSchema),
})
export type UpdateCafeInput = v.InferOutput<typeof updateCafeSchema>

/** The owner's settings page (`settings:manage`), in the API contract (docs/plans/api-contract.md). */
export const cafeContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/cafe', tags: ['Admin: cafe'], summary: 'Read the cafe profile' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(cafeSettingsSchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/admin/cafe', tags: ['Admin: cafe'], summary: 'Change the cafe name and logo', description: 'Send the `version` you read: 409 `VERSION_CONFLICT` when someone changed the cafe meanwhile.' })
    .input(v.object({ slug: cafeSlugParam, ...updateCafeSchema.entries }))
    .errors({ VERSION_CONFLICT: { status: 409, message: 'The cafe was changed by someone else. Reload it and try again.' } })
    .output(cafeSettingsSchema),
}

/**
 * The error code of a cafe page whose address names no cafe (D143), so the error page says "Cafe not
 * found" rather than "Page not found". Pages only: the API answers its usual `NOT_FOUND`.
 */
export const CAFE_NOT_FOUND = 'CAFE_NOT_FOUND'

/** A paused cafe's code, on its pages and its API alike (D134, D140). */
export const TENANT_SUSPENDED = 'TENANT_SUSPENDED'

/**
 * A cafe the signed-in account works in (`GET /api/me/cafes`, T2c, D144): its profile and the
 * workspaces it may open there (`admin` for an owner, `counter` for an owner or branch staff). A
 * paused cafe is listed too, so its people see why it's gone; its workspaces don't open.
 */
export const accountCafeSchema = v.object({
  ...cafeProfileSchema.entries,
  workspaces: v.array(v.picklist(WORKSPACES)),
})
export type AccountCafe = v.InferOutput<typeof accountCafeSchema>

/**
 * Where a cafe's installable app is described (D202): one web app manifest per workspace,
 * `/c/<slug>/counter.webmanifest` and `/c/<slug>/admin.webmanifest`, linked from that workspace's
 * pages. Public: it holds only the cafe's name, like its profile.
 */
export function webManifestPath(slug: string, workspace: Workspace): string {
  return `/c/${slug}/${workspace}.webmanifest`
}

/** A cafe's public profile, and the cafes the signed-in account works in (platform routes). */
export const cafesContract = {
  profile: oc
    .route({ method: 'GET', path: '/cafes/{cafeSlug}', tags: ['Cafes'], summary: 'A cafe\'s name, logo and status, by its address' })
    .input(v.object({ cafeSlug: pathIdParam }))
    .output(cafeProfileSchema),
  mine: oc
    .route({ method: 'GET', path: '/me/cafes', tags: ['Cafes'], summary: 'The cafes the account works in, with the workspaces it may open' })
    .output(v.array(accountCafeSchema)),
}
