// After a rush: what the database holds against what the servers answered. Returns problems in words.
import { DatabaseSync } from 'node:sqlite'

/** `since` is the moment before the first rush: only orders placed after it are checked. */
export function checkOrders(dbFile, runs, since) {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  const problems = []
  const count = (what, sql, ...params) => {
    const rows = db.prepare(sql).all(...params)
    if (rows.length) problems.push(`${rows.length} ${what}, for example ${JSON.stringify(rows[0])}`)
  }
  const placed = new Map(runs.flatMap(run => [...run.seen.orders]))
  const uncertain = runs.reduce((sum, run) => sum + run.seen.uncertain, 0)
  const stored = new Map(db.prepare('select id, tenant_id, branch_id, total_minor, pickup_number from orders indexed by orders_tenant_placed_idx where tenant_id in (select id from organization) and placed_at >= ?').all(since).map(row => [row.id, row]))
  for (const [id, order] of placed) {
    const row = stored.get(id)
    if (!row) problems.push(`Lost order ${id}`)
    else if (row.tenant_id !== order.cafe || row.branch_id !== order.branch) problems.push(`Order ${id} is in another cafe or branch`)
    else if (row.total_minor !== order.total) problems.push(`Order ${id} costs ${row.total_minor}, the quote said ${order.total}`)
    else if (row.pickup_number !== order.number) problems.push(`Order ${id} has another pickup number than the customer saw`)
  }
  const extra = [...stored.keys()].filter(id => !placed.has(id)).length
  // An answer that never came back may have been saved: only those may be missing from the answers.
  if (extra > uncertain) problems.push(`${extra} stored orders nobody was told about (${uncertain} answers were lost)`)
  for (const run of runs) {
    for (const [id, place] of run.seen.queues) {
      const row = stored.get(id)
      if (row && `${row.tenant_id}/${row.branch_id}` !== place) problems.push(`A counter saw order ${id} of another cafe or branch`)
    }
    if (run.seen.wrongCafe) problems.push(`${run.seen.wrongCafe} orders were readable under another cafe's address`)
    problems.push(...run.errors)
  }
  const recent = `with recent as (select * from orders indexed by orders_tenant_placed_idx where tenant_id in (select id from organization) and placed_at >= ?)`
  count('repeated pickup numbers', `${recent} select r.branch_id, r.business_date, r.pickup_number from recent r join orders o on o.branch_id = r.branch_id and o.business_date = r.business_date and o.pickup_number = r.pickup_number and o.id <> r.id`, since)
  count('orders whose lines do not add up to the total', `${recent} select r.id, r.total_minor, sum(l.total_minor) as lines from recent r left join order_lines l on l.order_id = r.id group by r.id having lines is not r.total_minor`, since)
  count('lines selling another cafe\'s item', `${recent} select l.id from recent r join order_lines l on l.order_id = r.id left join menu_items i on i.id = l.item_id where i.tenant_id is not r.tenant_id or l.tenant_id <> r.tenant_id`, since)
  count('paid orders without exactly one right payment', `${recent} select r.id from recent r left join counter_payments p on p.order_id = r.id where r.paid_at is not null group by r.id having count(p.id) <> 1 or max(p.amount_minor) <> r.total_minor or max(p.tenant_id) <> r.tenant_id`, since)
  count('payments of unpaid orders', `${recent} select r.id from recent r join counter_payments p on p.order_id = r.id where r.paid_at is null`, since)
  count('orders whose history does not match their version', `${recent} select r.id, r.version, count(e.id) as events from recent r left join order_events e on e.order_id = r.id group by r.id having events <> r.version`, since)
  db.close()
  return { orders: placed.size, problems }
}
