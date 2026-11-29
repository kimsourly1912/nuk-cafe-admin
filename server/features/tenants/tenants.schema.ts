import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { schema as authSchema } from '#auth/schema'

/**
 * The platform console's own table (D142). A cafe (tenant) is Better Auth's `organization`
 * (D134); this keeps every web address a cafe has ever had, the current one included, so an
 * address is never given to a second cafe and an old one keeps redirecting to its cafe's current
 * address (printed menus, bookmarks, Telegram messages already sent).
 */

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

export const tenantSlugs = sqliteTable('tenant_slugs', {
  slug: text().primaryKey(),
  tenantId: text().notNull().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  createdAt: integer({ mode: 'timestamp_ms' }).notNull().default(nowMs),
}, t => [
  index('tenant_slugs_tenant_idx').on(t.tenantId),
])

/**
 * The platform team's internal notes about a cafe (step P2, D189): a contact person, a phone and
 * free text. Platform-only: not on `organization`, whose fields Better Auth's organization
 * endpoints answer to the cafe's members. One row per cafe, made at the first save, versioned on
 * its own (a pause doesn't conflict with a note).
 */
export const tenantNotes = sqliteTable('tenant_notes', {
  tenantId: text().primaryKey().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  contactName: text(),
  /** E.164. */
  contactPhone: text(),
  notes: text(),
  version: integer().notNull().default(1),
  updatedAt: integer({ mode: 'timestamp_ms' }).notNull().default(nowMs),
  /** The super admin who saved last (plain text, as the audit's actor). */
  updatedBy: text(),
})

/**
 * A person's request for a cafe (D288): any account with a verified email asks; a super admin
 * approves (the cafe is created with the applicant as its first owner, `tenant_id` set) or rejects.
 * A platform row: no cafe exists until approval. Never deleted; `approved`, `rejected` and
 * `withdrawn` are final. Account erasure clears the personal fields (`contact_phone`, `note`,
 * `applicant_message`). The address isn't reserved: approval takes it, or is refused.
 */
export const cafeRequests = sqliteTable('cafe_requests', {
  id: text().primaryKey(),
  userId: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  cafeName: text().notNull(),
  requestedSlug: text().notNull(),
  branchName: text().notNull(),
  timezone: text().notNull(),
  /** E.164; `null` only after the account was erased. */
  contactPhone: text(),
  note: text(),
  status: text({ enum: ['pending', 'approved', 'rejected', 'withdrawn'] }).notNull().default('pending'),
  /** Why it was rejected: the platform team's, never shown to the applicant. */
  decisionReason: text(),
  /** What the applicant reads when it was rejected; `null`: a fixed text. */
  applicantMessage: text(),
  decidedBy: text().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  decidedAt: integer({ mode: 'timestamp_ms' }),
  /** The cafe made from it: set exactly when approved. */
  tenantId: text().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  version: integer().notNull().default(1),
  createdAt: integer({ mode: 'timestamp_ms' }).notNull().default(nowMs),
  updatedAt: integer({ mode: 'timestamp_ms' }).notNull().default(nowMs),
}, t => [
  // One open request per account: the database refuses a second, whatever the app checked.
  uniqueIndex('cafe_requests_one_pending_idx').on(t.userId).where(sql`${t.status} = 'pending'`),
  index('cafe_requests_status_idx').on(t.status, t.createdAt),
  index('cafe_requests_user_idx').on(t.userId, t.createdAt),
  check('cafe_requests_status_check', sql`${t.status} in ('pending', 'approved', 'rejected', 'withdrawn')`),
  check('cafe_requests_tenant_check', sql`(${t.status} = 'approved') = (${t.tenantId} is not null)`),
])
