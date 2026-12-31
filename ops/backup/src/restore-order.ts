/**
 * Puts a D1 export (the nightly backup's decrypted `.sql`, D225) into an order that D1 can load.
 *
 * D1's dump writes each table's `CREATE TABLE` followed by its rows, in the order the tables were
 * created, and every index after all rows. D1 always enforces foreign keys, so loading that file
 * fails: a row whose parent table doesn't exist yet stops it (`no such table: main.user`), and so
 * does a composite reference whose parent's unique index doesn't exist yet (`foreign key
 * mismatch`). `PRAGMA defer_foreign_keys` at the top of the dump defers only missing parent rows.
 *
 * This keeps every statement exactly as written and only moves them: the pragma, every table, every
 * index, then each table's rows with parent tables first, then the rest (sqlite_sequence,
 * statistics, triggers, views) in the dump's order. Statements are lines ending in `;`: the dump
 * writes each row on one line, with newlines in values escaped. Used by `ops/backup/restore/order-dump.mjs`.
 */

export interface OrderedDump {
  sql: string
  statements: number
  tables: number
  /** Tables in the order their rows are loaded. */
  dataOrder: string[]
  /** One statement per table giving its row count, to compare two restores of the same backup (D1 refuses a long UNION ALL). */
  countQuery: string
}

const TABLE_NAME = /^(?:CREATE TABLE(?: IF NOT EXISTS)?|INSERT INTO)\s+[`"[]?([^`"\]\s(]+)/
const REFERENCE = /REFERENCES\s+[`"[]?([^`"\]\s(]+)/g

function splitStatements(dump: string): string[] {
  const statements: string[] = []
  let current: string[] = []
  for (const line of dump.split('\n')) {
    if (current.length === 0 && !line.trim()) continue
    current.push(line)
    if (/;\s*$/.test(line)) {
      statements.push(current.join('\n'))
      current = []
    }
  }
  if (current.some(line => line.trim())) throw new Error('The dump ends in the middle of a statement: is the file complete?')
  return statements
}

export function orderDumpForRestore(dump: string): OrderedDump {
  const statements = splitStatements(dump)
  const head: string[] = []
  const tables = new Map<string, string>()
  const indexes: string[] = []
  const rows = new Map<string, string[]>()
  const tail: string[] = []
  for (const statement of statements) {
    const name = statement.match(TABLE_NAME)?.[1]
    if (/^PRAGMA defer_foreign_keys/i.test(statement)) head.push(statement)
    else if (statement.startsWith('CREATE TABLE') && name && !name.startsWith('sqlite_')) tables.set(name, statement)
    else if (/^CREATE (UNIQUE )?INDEX/.test(statement)) indexes.push(statement)
    else if (statement.startsWith('INSERT INTO') && name && tables.has(name)) {
      const tableRows = rows.get(name)
      if (tableRows) tableRows.push(statement)
      else rows.set(name, [statement])
    }
    else tail.push(statement)
  }

  const parents = new Map([...tables].map(([name, sql]) => [name, [...sql.matchAll(REFERENCE)].map(match => match[1]!).filter(parent => parent !== name && tables.has(parent))]))
  const dataOrder: string[] = []
  const placed = new Set<string>()
  function place(name: string, path: string[]) {
    if (placed.has(name)) return
    if (path.includes(name)) throw new Error(`Foreign keys form a cycle (${[...path, name].join(' → ')}): order this dump by hand.`)
    for (const parent of parents.get(name) ?? []) place(parent, [...path, name])
    placed.add(name)
    dataOrder.push(name)
  }
  for (const name of tables.keys()) place(name, [])

  const ordered = [...head, ...tables.values(), ...indexes, ...dataOrder.flatMap(name => rows.get(name) ?? []), ...tail]
  // Only moved, never added, dropped or changed.
  if (ordered.length !== statements.length || [...ordered].sort().join('\n') !== [...statements].sort().join('\n')) {
    throw new Error('Reordering changed the statements: stop and report this.')
  }
  const countQuery = [...tables.keys()].sort().map(name => `SELECT '${name}' AS table_name, count(*) AS row_count FROM "${name}";`).join('\n')
  return { sql: `${ordered.join('\n')}\n`, statements: statements.length, tables: tables.size, dataOrder, countQuery }
}
