import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { DesignPalette, DesignSize, DesignTemplate, MenuDesignContent } from '#shared/contracts/menu-designs'
import { DESIGN_SCHEMA_VERSION } from '#shared/contracts/menu-designs'
import { branches } from '#server/db/tables'
import type { Db, Statement } from '#server/utils/batch'
import { updateAtVersion } from '#server/utils/batch'
import { atVersion, byId, firstRow, inTenant } from '#server/utils/query'
import { menuDesigns } from './menu-designs.schema'

// --- Row types ---

export interface DesignSummaryRow {
  id: string
  name: string
  branchId: string
  branchName: string
  size: DesignSize
  palette: DesignPalette
  template: DesignTemplate
  version: number
  createdAt: Date
  updatedAt: Date
}

export type DesignRow = DesignSummaryRow & { design: MenuDesignContent }

/** What the list shows, with three choices read out of the design: the list never loads the designs themselves. */
const summaryColumns = {
  id: menuDesigns.id,
  name: menuDesigns.name,
  branchId: menuDesigns.branchId,
  branchName: branches.name,
  size: sql<DesignSize>`json_extract(${menuDesigns.design}, '$.size')`.as('size'),
  palette: sql<DesignPalette>`json_extract(${menuDesigns.design}, '$.palette')`.as('palette'),
  template: sql<DesignTemplate>`json_extract(${menuDesigns.design}, '$.template')`.as('template'),
  version: menuDesigns.version,
  createdAt: menuDesigns.createdAt,
  updatedAt: menuDesigns.updatedAt,
}

const itsBranch = and(eq(branches.tenantId, menuDesigns.tenantId), eq(branches.id, menuDesigns.branchId))

// --- Reads ---

/** The cafe's designs, last changed first; at most MAX_MENU_DESIGNS. */
export function listDesigns(db: Db, tenantId: string): Promise<DesignSummaryRow[]> {
  return db.select(summaryColumns).from(menuDesigns).innerJoin(branches, itsBranch)
    .where(inTenant(menuDesigns, tenantId))
    .orderBy(desc(menuDesigns.updatedAt), asc(menuDesigns.id))
}

export function findDesign(db: Db, tenantId: string, id: string): Promise<DesignRow | undefined> {
  return firstRow(db.select({ ...summaryColumns, design: menuDesigns.design }).from(menuDesigns).innerJoin(branches, itsBranch)
    .where(byId(menuDesigns, tenantId, id)))
}

// --- Guards ---

/** The count of the cafe's designs: awaited, or inside `requireAtMost`. */
export const designCount = (db: Db, tenantId: string) => db.$count(menuDesigns, inTenant(menuDesigns, tenantId))

// --- Write statements ---

export interface NewDesign {
  id: string
  tenantId: string
  branchId: string
  name: string
  design: MenuDesignContent
  userId: string
  now: Date
}

export function insertDesignStatement(db: Db, row: NewDesign): Statement {
  const { userId, now, ...values } = row
  return db.insert(menuDesigns).values({ ...values, schemaVersion: DESIGN_SCHEMA_VERSION, version: 1, createdBy: userId, updatedBy: userId, createdAt: now, updatedAt: now })
}

/** Changes the design if it's still at `version`. Follow it with `requireOneChange`. */
export function updateDesignStatement(db: Db, key: { tenantId: string, id: string, version: number }, change: { name: string } | { branchId: string, design: MenuDesignContent }, by: { userId: string, now: Date }): Statement {
  const content = 'design' in change ? { ...change, schemaVersion: DESIGN_SCHEMA_VERSION } : change
  return updateAtVersion(db, menuDesigns, key, { ...content, updatedBy: by.userId, updatedAt: by.now })
}

/** Deletes the design if it's still at `version`. Follow it with `requireOneChange`. */
export function deleteDesignStatement(db: Db, key: { tenantId: string, id: string, version: number }): Statement {
  return db.delete(menuDesigns).where(atVersion(menuDesigns, key.tenantId, key.id, key.version))
}
