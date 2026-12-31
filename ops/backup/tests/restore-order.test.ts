import { createClient } from '@libsql/client'
import { describe, expect, it } from 'vitest'
import { orderDumpForRestore } from '../src/restore-order'

// The restore drill's reordering (D225 follow-up, docs/server/backup-restore-drill.md), against real
// SQLite with foreign keys enforced, as D1 always has them. The fixture copies the shape of D1's
// dump (miniflare's dumpSql, which `wrangler d1 export --local` uses): each table's CREATE and rows
// in creation order, a child table created before its parent, a composite reference whose unique
// index comes after the rows, escaped newlines, sqlite_sequence and indexes at the end.
const DUMP = [
  'PRAGMA defer_foreign_keys=TRUE;',
  'CREATE TABLE IF NOT EXISTS "d1_migrations"(',
  '\t\tid         INTEGER PRIMARY KEY AUTOINCREMENT,',
  '\t\tname       TEXT UNIQUE',
  ');',
  'INSERT INTO "d1_migrations" ("id","name") VALUES(1,\'0000_initial.sql\');',
  'CREATE TABLE `account` (',
  '\t`id` text PRIMARY KEY NOT NULL,',
  '\t`user_id` text NOT NULL,',
  '\tFOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade',
  ');',
  'INSERT INTO "account" ("id","user_id") VALUES(\'acc_1\',\'usr_1\');',
  'CREATE TABLE `organization` (',
  '\t`id` text PRIMARY KEY NOT NULL',
  ');',
  'INSERT INTO "organization" ("id") VALUES(\'cafe_a\');',
  'INSERT INTO "organization" ("id") VALUES(\'cafe_b\');',
  'CREATE TABLE `user` (',
  '\t`id` text PRIMARY KEY NOT NULL,',
  '\t`name` text NOT NULL',
  ');',
  'INSERT INTO "user" ("id","name") VALUES(\'usr_1\',replace(\'កាហ្វេ it\'\'s;\\nline two\',\'\\n\',char(10)));',
  'CREATE TABLE `branches` (',
  '\t`id` text PRIMARY KEY NOT NULL,',
  '\t`tenant_id` text NOT NULL,',
  '\tFOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict',
  ');',
  'INSERT INTO "branches" ("id","tenant_id") VALUES(\'br_1\',\'cafe_a\');',
  'CREATE TABLE "orders" (',
  '\t`id` text PRIMARY KEY NOT NULL,',
  '\t`tenant_id` text NOT NULL,',
  '\t`branch_id` text NOT NULL,',
  '\t`total_minor` integer NOT NULL,',
  '\tFOREIGN KEY (`tenant_id`,`branch_id`) REFERENCES `branches`(`tenant_id`,`id`) ON UPDATE no action ON DELETE restrict',
  ');',
  'INSERT INTO "orders" ("id","tenant_id","branch_id","total_minor") VALUES(\'ord_1\',\'cafe_a\',\'br_1\',1250);',
  'CREATE TABLE `job_runs` (',
  '\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL',
  ');',
  'INSERT INTO "job_runs" ("id") VALUES(7);',
  'DELETE FROM sqlite_sequence;',
  'INSERT INTO "sqlite_sequence" ("name","seq") VALUES(\'d1_migrations\',1);',
  'INSERT INTO "sqlite_sequence" ("name","seq") VALUES(\'job_runs\',7);',
  'CREATE UNIQUE INDEX `branches_tenant_id_idx` ON `branches` (`tenant_id`,`id`);',
  'CREATE INDEX `orders_branch_idx` ON `orders` (`tenant_id`,`branch_id`);',
].join('\n')

/** Loads a dump into a new in-memory database with foreign keys on, as D1 does. */
async function load(sql: string) {
  const db = createClient({ url: 'file::memory:' })
  await db.execute('PRAGMA foreign_keys = ON')
  await db.executeMultiple(sql)
  return db
}

describe('ordering a D1 backup for restore', () => {
  it('the dump as D1 writes it does not load with foreign keys enforced', async () => {
    await expect(load(DUMP)).rejects.toThrow(/no such table: main\.user/)
  })

  it('rows wait for their parent table, and composite references for the parent\'s unique index', async () => {
    const rowsFirst = orderDumpForRestore(DUMP).sql.split('\n').filter(line => !line.startsWith('CREATE UNIQUE INDEX')).join('\n')
    await expect(load(rowsFirst)).rejects.toThrow(/foreign key mismatch/)
  })

  it('the reordered dump loads every row, value and sequence unchanged, with no violations', async () => {
    const ordered = orderDumpForRestore(DUMP)
    expect(ordered).toMatchObject({ statements: 21, tables: 7 })
    expect(ordered.dataOrder.indexOf('user')).toBeLessThan(ordered.dataOrder.indexOf('account'))
    expect(ordered.dataOrder.indexOf('branches')).toBeLessThan(ordered.dataOrder.indexOf('orders'))
    const db = await load(ordered.sql)
    try {
      expect((await db.execute('SELECT name FROM user')).rows[0]!.name).toBe('កាហ្វេ it\'s;\nline two')
      expect((await db.execute('SELECT id, tenant_id, total_minor FROM orders')).rows).toMatchObject([{ id: 'ord_1', tenant_id: 'cafe_a', total_minor: 1250 }])
      expect((await db.execute('SELECT count(*) AS n FROM organization')).rows[0]!.n).toBe(2)
      expect((await db.execute('SELECT seq FROM sqlite_sequence WHERE name = \'job_runs\'')).rows[0]!.seq).toBe(7)
      expect((await db.execute('PRAGMA integrity_check')).rows[0]!.integrity_check).toBe('ok')
      expect((await db.execute('PRAGMA foreign_key_check')).rows).toEqual([])
      const counts = await db.batch(ordered.countQuery.split('\n'))
      expect(counts.map(result => [result.rows[0]!.table_name, result.rows[0]!.row_count])).toEqual([
        ['account', 1], ['branches', 1], ['d1_migrations', 1], ['job_runs', 1], ['orders', 1], ['organization', 2], ['user', 1],
      ])
    }
    finally {
      db.close()
    }
  })

  it('only moves statements: the same ones, each byte for byte', () => {
    const statements = (sql: string) => sql.trim().replace(/;$/, '').split(/;\n/).map(s => s.trim()).sort()
    expect(statements(orderDumpForRestore(DUMP).sql)).toEqual(statements(DUMP))
  })

  it('orders tables of many rows in moments, each table\'s rows as they were', () => {
    const rows = (table: string) => Array.from({ length: 40_000 }, (_, i) => `INSERT INTO "${table}" ("id") VALUES(${i});`)
    const child = 'CREATE TABLE `child` (`id` integer REFERENCES `parent`(`id`));'
    const parent = 'CREATE TABLE `parent` (`id` integer PRIMARY KEY);'
    const started = performance.now()
    const { sql } = orderDumpForRestore([child, ...rows('child'), parent, ...rows('parent')].join('\n'))
    // About 0.1 s. Copying a table's earlier rows for each new one takes over 10 s.
    expect(performance.now() - started).toBeLessThan(4000)
    expect(sql === `${[child, parent, ...rows('parent'), ...rows('child')].join('\n')}\n`).toBe(true)
  })

  it('refuses a truncated dump instead of loading part of it', () => {
    expect(() => orderDumpForRestore(`${DUMP}\nINSERT INTO "user" ("id","name") VALUES('usr_2',`)).toThrow('middle of a statement')
  })

  it('refuses a foreign-key cycle instead of guessing an order', () => {
    const cycle = 'CREATE TABLE `a` (`id` text PRIMARY KEY, `b_id` text REFERENCES `b`(`id`));\nCREATE TABLE `b` (`id` text PRIMARY KEY, `a_id` text REFERENCES `a`(`id`));'
    expect(() => orderDumpForRestore(cycle)).toThrow(/cycle \(a → b → a\)/)
  })
})
