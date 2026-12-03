// Restore drill helper (D225, docs/server/backup-restore-drill.md): reorders a decrypted D1 backup
// so `wrangler d1 execute --file` can load it with foreign keys enforced. Reads and writes local
// files only; contacts nothing. Needs Node 24 (it imports the TypeScript module directly).
// Also writes <ordered>.counts.sql: one statement per table giving its row count.
// Usage: node ops/backup/restore/order-dump.mjs <angder.sql> <angder.restore.sql>
import { readFileSync, writeFileSync } from 'node:fs'
import { orderDumpForRestore } from '../src/restore-order.ts'

const [input, output] = process.argv.slice(2)
if (!input || !output || input === output) {
  console.error('Usage: node ops/backup/restore/order-dump.mjs <decrypted.sql> <ordered.sql> (two different files)')
  process.exit(2)
}
const ordered = orderDumpForRestore(readFileSync(input, 'utf8'))
writeFileSync(output, ordered.sql, { flag: 'wx', mode: 0o600 })
writeFileSync(`${output}.counts.sql`, `${ordered.countQuery}\n`, { flag: 'wx' })
console.log(`${ordered.statements} statements kept, ${ordered.tables} tables; rows load parents first. Wrote ${output} and ${output}.counts.sql.`)
