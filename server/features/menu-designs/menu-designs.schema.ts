import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { schema as authSchema } from '#auth/schema'
import type { MenuDesignContent } from '#shared/contracts/menu-designs'
import { newId } from '#server/utils/ids'
import { branches, tenantId } from '#server/features/branches/branches.schema'

/**
 * Menu Studio's designs (D345): the pages an owner lays out from the cafe's menu. Registered with
 * NuxtHub through the `hub:db:schema:extend` hook.
 */

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`
const instant = () => integer({ mode: 'timestamp_ms' })

/**
 * One design. Its content is checked by the shared contract before every write and names menu items
 * and categories by id only, without a foreign key: a deleted one is left out when the page is
 * drawn. Nothing points at a design, so it's deleted for good.
 */
export const menuDesigns = sqliteTable('menu_designs', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  /** Whose menu its QR code opens. */
  branchId: text().notNull(),
  name: text().notNull(),
  /** The shape of `design` (`DESIGN_SCHEMA_VERSION`). */
  schemaVersion: integer().notNull().default(1),
  design: text({ mode: 'json' }).$type<MenuDesignContent>().notNull(),
  version: integer().notNull().default(1),
  createdBy: text().references(() => authSchema!.user.id, { onDelete: 'set null' }),
  updatedBy: text().references(() => authSchema!.user.id, { onDelete: 'set null' }),
  createdAt: instant().notNull().default(nowMs),
  updatedAt: instant().notNull().default(nowMs),
}, t => [
  foreignKey({ name: 'menu_designs_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete('restrict'),
  index('menu_designs_tenant_updated_idx').on(t.tenantId, t.updatedAt),
  check('menu_designs_name_check', sql`length(${t.name}) between 1 and 60`),
])
