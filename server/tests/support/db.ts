import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createClient } from '@libsql/client'
import type { Client, InStatement } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import type { Logger } from 'drizzle-orm/logger'
import type { PlanId } from '#shared/contracts/plans'
import type { Db } from '#server/utils/batch'
import { and, eq, sql } from 'drizzle-orm'
import { inject } from 'vitest'
import { trackClient } from './clients'
import { branches, branchStaff, member, organization, user } from '#server/db/tables'
import { tenantSlugs } from '#server/features/tenants/tenants.schema'
import { tenantPlans } from '#server/features/plans/plans.schema'
import { orderLines, orders } from '#server/features/orders/orders.schema'

const migrationsDir = fileURLToPath(new URL('../../../server/db/migrations/sqlite', import.meta.url))

/** D1 refuses a statement with more bound parameters than this ("too many SQL variables"); libsql allows 32,766. */
export const D1_MAX_PARAMS = 100

/** D1 refuses a LIKE or GLOB pattern over 50 bytes ("LIKE or GLOB pattern too complex"); libsql allows 50,000. */
export const D1_MAX_PATTERN_BYTES = 50

type Stmt = string | { sql: string, args?: unknown[] | Record<string, unknown> }
const paramCount = (stmt: Stmt) => typeof stmt === 'string' ? 0 : Array.isArray(stmt.args) ? stmt.args.length : Object.keys(stmt.args ?? {}).length

function checkParams(stmt: Stmt) {
  const n = paramCount(stmt)
  if (n > D1_MAX_PARAMS) throw new Error(`too many SQL variables: ${n} bound parameters (D1 allows ${D1_MAX_PARAMS}) in: ${typeof stmt === 'string' ? stmt : stmt.sql.slice(0, 120)}`)
  // Which argument is the pattern isn't known here, so any long text bound beside a like/glob counts:
  // stricter than D1, never looser. Real D1 stays the authority.
  if (typeof stmt === 'string' || !/\b(?:like|glob)\b/i.test(stmt.sql)) return
  const args = Array.isArray(stmt.args) ? stmt.args : Object.values(stmt.args ?? {})
  for (const arg of args) {
    if (typeof arg === 'string' && new TextEncoder().encode(arg).length > D1_MAX_PATTERN_BYTES) throw new Error(`LIKE or GLOB pattern too complex: ${arg.length} characters bound beside like/glob (D1 allows ${D1_MAX_PATTERN_BYTES} bytes) in: ${stmt.sql.slice(0, 120)}`)
  }
}

/** The client, refusing what D1 refuses: more than 100 bound parameters in one statement, a LIKE pattern over 50 bytes. */
function likeD1(client: Client): Client {
  return new Proxy(client, {
    get(target, key, receiver) {
      if (key === 'execute') {
        return (stmt: Stmt, args?: unknown[]) => {
          checkParams(args ? { sql: stmt as string, args } : stmt)
          return target.execute(stmt as never, args as never)
        }
      }
      if (key === 'batch') {
        return (stmts: Stmt[], mode?: unknown) => {
          stmts.forEach(checkParams)
          return target.batch(stmts as never, mode as never)
        }
      }
      const value = Reflect.get(target, key, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * A fresh in-memory SQLite database with every checked-in migration applied, in the same
 * snake_case mode NuxtHub uses. Foreign keys are enforced, as they always are on D1, and so is
 * D1's limit of 100 bound parameters per statement. Closed after the test that opened it, or after
 * the file when opened outside a test (`./clients.ts`, D176).
 */
export async function createTestDb(options: { logger?: Logger } = {}): Promise<Db> {
  const client = trackClient(createClient({ url: ':memory:' }))
  // The whole schema and its rows in one transaction, then foreign keys on: the pragma can't
  // change inside a transaction, and copied rows needn't be in key order.
  await client.batch(await migratedSchema(), 'write')
  await client.execute('PRAGMA foreign_keys = ON')
  return drizzle({ client: likeD1(client), casing: 'snake_case', logger: options.logger })
}

declare module 'vitest' {
  interface ProvidedContext {
    migratedSchema: InStatement[]
  }
}

let migrated: Promise<InStatement[]> | undefined

/**
 * What the checked-in migrations build, as statements that recreate it. The server project's
 * global setup builds it once per run (`server/tests/support/global-setup.ts`); a project without
 * it builds it once per test file. Replaying the 41 migration files took about 230 ms per database,
 * the dump about 14 ms (D174).
 */
export function migratedSchema(): Promise<InStatement[]> {
  return migrated ??= Promise.resolve(inject('migratedSchema') ?? buildMigratedSchema())
}

/** Runs every migration on a scratch database and dumps the result (`dumpSchema`). */
export async function buildMigratedSchema(): Promise<InStatement[]> {
  const client = await createTestClient()
  for (const file of migrationFiles()) await applyMigration(client, file)
  const statements = await dumpSchema(client)
  client.close()
  return statements
}

/** A database's tables, indexes, triggers and views (`sqlite_master`, in creation order), then every row of its tables. */
export async function dumpSchema(client: Client): Promise<InStatement[]> {
  const objects = (await client.execute(`SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid`)).rows
  const statements: InStatement[] = objects.map(object => String(object.sql))
  for (const name of objects.filter(object => object.type === 'table').map(object => String(object.name))) {
    // Generated columns (hidden 2 and 3) can't be inserted.
    const columns = (await client.execute({ sql: 'SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0', args: [name] })).rows.map(column => `"${String(column.name)}"`)
    const insert = `INSERT INTO "${name}" (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
    for (const row of (await client.execute(`SELECT ${columns.join(', ')} FROM "${name}"`)).rows) {
      statements.push({ sql: insert, args: columns.map((_, i) => row[i]!) })
    }
  }
  return statements
}

/** An empty in-memory database like `createTestDb`'s (foreign keys on, D1's parameter limit), no migrations. */
export async function createTestClient(): Promise<Client> {
  const client = likeD1(trackClient(createClient({ url: ':memory:' })))
  await client.execute('PRAGMA foreign_keys = ON')
  return client
}

/** The checked-in migration files, in order (`0000_initial.sql`, …). */
export const migrationFiles = () => readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort()

/** Runs one migration file statement by statement, as NuxtHub does. */
export async function applyMigration(client: Client, file: string) {
  const statements = readFileSync(`${migrationsDir}/${file}`, 'utf8').split('--> statement-breakpoint')
  for (const statement of statements) {
    if (statement.trim()) await client.execute(statement)
  }
}

let users = 0

/** A Better Auth user row: what sign-up creates, with its email confirmed. */
export async function createUser(db: Db, email = `user${++users}@example.com`, name = 'Test User') {
  const rows: { id: string, email: string }[] = await db.insert(user).values({ id: crypto.randomUUID(), email, name, emailVerified: true }).returning({ id: user.id, email: user.email })
  return rows[0]!
}

/** The person proved their email (D316), keeping the account's version. A cafe-made account starts without. */
export async function setEmailConfirmed(db: Db, userId: string, emailVerified = true) {
  const [row] = await db.select({ at: user.updatedAt }).from(user).where(eq(user.id, userId))
  await db.update(user).set({ emailVerified, updatedAt: row!.at }).where(eq(user.id, userId))
}

/** The tenant tests act in (D134): `ensureTenant` creates it, actors name it. */
export const TEST_TENANT = 'tenant-1'

/** A tenant (a Better Auth organization), once per database. */
export async function ensureTenant(db: Db, id = TEST_TENANT, slug = id) {
  await db.insert(organization).values({ id, name: `Cafe ${id}`, slug, status: 'active', createdAt: new Date() }).onConflictDoNothing()
  // Its address in the address history, as the platform console keeps it (D142).
  await db.insert(tenantSlugs).values({ slug, tenantId: id }).onConflictDoNothing()
  // On Free, as every new cafe is (D328).
  await db.insert(tenantPlans).values({ tenantId: id, plan: 'free' }).onConflictDoNothing()
  return id
}

/**
 * Puts a tenant (`TEST_TENANT` unless named) on a plan, as a super admin's change does: the row's
 * version moves. A test of a paid feature starts with `setPlan(db, 'business')`.
 */
export async function setPlan(db: Db, plan: PlanId, options: { tenantId?: string, paidUntil?: string, extraBranches?: number } = {}) {
  const { tenantId = TEST_TENANT, paidUntil = '2099-12-31', extraBranches = 0 } = options
  await ensureTenant(db, tenantId)
  await db.update(tenantPlans)
    .set({ plan, paidUntil: plan === 'free' ? null : paidUntil, extraBranches, version: sql`${tenantPlans.version} + 1` })
    .where(eq(tenantPlans.tenantId, tenantId))
}

/** A branch of a tenant (`TEST_TENANT` unless named), creating the tenant if needed. */
export async function insertBranch(db: Db, values: { id: string, name: string, timezone: string, status?: string | null, tenantId?: string, address?: string | null, phone?: string | null }) {
  const tenantId = await ensureTenant(db, values.tenantId)
  await db.insert(branches).values({ ...values, tenantId, status: (values.status ?? 'active') as 'active' | 'archived', createdAt: new Date() })
}

let soldLines = 0

/**
 * A paid-for order of the tenant (`TEST_TENANT` unless named) whose one line sold `itemId`, under
 * `categoryId` and at dining table `tableId` when given, at a branch of its own. Orders name menu
 * records and tables without foreign keys, as they keep what was sold.
 */
export async function insertSoldLine(db: Db, sold: { itemId: string, categoryId?: string, tableId?: string }, tenantId = TEST_TENANT) {
  const id = `sold-${++soldLines}`
  await insertBranch(db, { id: `${id}-branch`, name: id, timezone: 'Asia/Phnom_Penh', tenantId })
  const customer = await createUser(db)
  const now = new Date()
  await db.insert(orders).values({ id, tenantId, branchId: `${id}-branch`, customerId: customer.id, businessDate: '2026-10-24', pickupNumber: 1, orderType: sold.tableId ? 'dine_in' : 'pickup', tableId: sold.tableId ?? null, tableLabel: sold.tableId ? 'Table 1' : null, subtotalMinor: 350, totalMinor: 350, placedAt: now, paymentDueAt: now, status: 'completed' })
  await db.insert(orderLines).values({ tenantId, orderId: id, position: 0, itemId: sold.itemId, variationId: 'variation', itemName: 'Latte', categoryId: sold.categoryId ?? null, categoryName: sold.categoryId ? 'Coffee' : null, detail: '', modifiers: [], unitPriceMinor: 350, quantity: 1, totalMinor: 350 })
  return id
}

/** An owner of the tenant (`TEST_TENANT` unless named): the admin app's user (D52, D134). */
export async function createAdmin(db: Db, email?: string, tenantId = TEST_TENANT) {
  const row = await createUser(db, email, 'Admin')
  await ensureTenant(db, tenantId)
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: tenantId, userId: row.id, role: 'owner', createdAt: new Date() })
  return { userId: row.id, email: row.email }
}

/** Someone working at a branch (`manager` or `staff`): a member of its tenant with a `branch_staff` row (D134). */
export async function addBranchStaff(db: Db, branchId: string, userId: string, role: string, tenantId = TEST_TENANT) {
  const [known] = await db.select({ id: member.id }).from(member).where(and(eq(member.organizationId, tenantId), eq(member.userId, userId)))
  if (!known) await db.insert(member).values({ id: crypto.randomUUID(), organizationId: tenantId, userId, role: 'member', createdAt: new Date() })
  await db.insert(branchStaff).values({ tenantId, branchId, userId, role: role as 'manager' | 'staff', createdAt: new Date() })
}
