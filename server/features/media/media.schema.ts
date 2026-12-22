import { sql } from 'drizzle-orm'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { PhotoEdit } from '#shared/contracts/media'
import { newId } from '#server/utils/ids'
import { tenantId } from '#server/features/branches/branches.schema'

/**
 * Uploaded files (docs/server/data-model.md → Media, D57). The bytes live in R2 (NuxtHub blob);
 * this row is what the database knows about them. Registered with NuxtHub through the
 * `hub:db:schema:extend` hook; column names are snake_case in SQL.
 */

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`
const instant = () => integer({ mode: 'timestamp_ms' })

export const MEDIA_STATES = ['temporary', 'attached'] as const
/** The files that belong to another upload: a menu photo's, made from its source (D158), and a poster's `small` copy (D310). */
export const MEDIA_VARIANTS = ['card', 'detail', 'detailSmall', 'small'] as const

/**
 * An upload is `temporary` until a record references it (`attached`); releasing it (the record
 * dropped or replaced it) makes it temporary again. Temporary assets whose state is older than
 * 24 hours are deleted, row and object, by `media:purge-temporary`.
 */
export const mediaAssets = sqliteTable('media_assets', {
  id: text().primaryKey().$defaultFn(() => newId()),
  // The tenant that uploaded it (D136); its object key starts with `t/<tenantId>/` since then.
  tenantId: tenantId(),
  objectKey: text().notNull().unique(),
  mimeType: text().notNull(),
  byteSize: integer().notNull(),
  /** Hex SHA-256 of the bytes, for integrity checks and spotting duplicates later. */
  sha256: text().notNull(),
  state: text({ enum: MEDIA_STATES }).notNull().default('temporary'),
  uploadedBy: text(),
  createdAt: instant().notNull().default(nowMs),
  /** When `state` last changed: the 24 hours of a temporary asset count from here. */
  stateChangedAt: instant().notNull().default(nowMs),
  /**
   * A menu photo (D158) is its private source (this row, `edit` set) and the files made from it,
   * each pointing at it with `parent_id` and naming its `variant`. Only the source's `state` counts:
   * attaching, releasing and purging act on it, and its files go with it. A poster (D310) is its
   * public original (no `edit`) and its `small` copy, in the same way.
   */
  parentId: text().references((): AnySQLiteColumn => mediaAssets.id, { onDelete: 'cascade' }),
  variant: text({ enum: MEDIA_VARIANTS }),
  width: integer(),
  height: integer(),
  /** The source's tiny blurred preview (a data URL), shown while the files load. */
  placeholder: text(),
  /** How the editor made the files from the source, to edit it again. */
  edit: text({ mode: 'json' }).$type<PhotoEdit>(),
}, t => [
  check('media_assets_state_check', sql`${t.state} in ('temporary', 'attached')`),
  check('media_assets_size_check', sql`${t.byteSize} > 0`),
  index('media_assets_purge_idx').on(t.state, t.stateChangedAt),
  index('media_assets_tenant_idx').on(t.tenantId, t.createdAt),
  index('media_assets_parent_idx').on(t.parentId),
])

/** Durable deletion work, including provisional uploads that never acquired an asset row. */
export const mediaObjectDeletions = sqliteTable('media_object_deletions', {
  objectKey: text().primaryKey(),
  tenantId: tenantId(),
  nextAttemptAt: instant().notNull().default(nowMs),
}, t => [index('media_object_deletions_due_idx').on(t.nextAttemptAt)])
