// @module-tag slow (replays the migrations one by one for each test; see vitest.config.ts)
import { describe, expect, it } from 'vitest'
import { applyMigration, createTestClient, migrationFiles } from '#server/tests/support/db'

// Migrations that change tables holding data are checked against data, not only an empty
// database: staging runs them over its rows.
describe('0064_branch_explore_pin', () => {
  it('upgrades a linked branch in place and enforces coordinate pairs and ranges', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0064_branch_explore_pin.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.execute('pragma foreign_keys = on')
    await client.batch([
      'insert into organization (id, name, slug, created_at) values (\'cafe\', \'Cafe\', \'cafe\', 1)',
      'insert into branches (id, tenant_id, name, timezone) values (\'branch\', \'cafe\', \'Main\', \'Asia/Phnom_Penh\')',
      'insert into branch_layouts (tenant_id, branch_id, version) values (\'cafe\', \'branch\', 7)',
    ])
    await applyMigration(client, files[at]!)
    const saved = await client.execute('select latitude, longitude from branches where id = \'branch\'')
    expect({ ...saved.rows[0] }).toEqual({ latitude: null, longitude: null })
    const layout = await client.execute('select version from branch_layouts where branch_id = \'branch\'')
    expect(layout.rows[0]?.version).toBe(7)
    expect((await client.execute('pragma foreign_key_check')).rows).toEqual([])
    for (const values of ['latitude = 1', 'longitude = 1', 'latitude = 91, longitude = 1', 'latitude = 1, longitude = -181']) {
      await expect(client.execute(`update branches set ${values} where id = 'branch'`)).rejects.toThrow(/CHECK/)
    }
    await client.execute('update branches set latitude = -90, longitude = 180 where id = \'branch\'')
    await client.execute('update branches set latitude = null, longitude = null where id = \'branch\'')
  })
})

describe('0052_member_unique', () => {
  async function upTo0052() {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0052_member_unique.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t1', 'NUK Cafe', 'nuk', 1), ('t2', 'Brown Bean', 'brown-bean', 1)`,
      `insert into user (id, name, email, email_verified, created_at, updated_at) values ('u1', 'Kim', 'kim@example.com', 1, 1, 1), ('u2', 'Dara', 'dara@example.com', 1, 1, 1)`,
    ])
    return { client, apply: () => applyMigration(client, files[at]!) }
  }
  const members = async (client: Awaited<ReturnType<typeof createTestClient>>) =>
    (await client.execute('select id, organization_id, user_id, role from member order by id')).rows.map(row => ({ ...row }))

  it('keeps one person in two cafes and two people in one, then refuses a second membership in the same cafe', async () => {
    const { client, apply } = await upTo0052()
    await client.execute(`insert into member (id, organization_id, user_id, role, created_at) values ('m1', 't1', 'u1', 'owner', 1), ('m2', 't2', 'u1', 'member', 1), ('m3', 't1', 'u2', 'member', 1)`)
    await apply()
    expect(await members(client)).toHaveLength(3)
    await expect(client.execute(`insert into member (id, organization_id, user_id, role, created_at) values ('m4', 't1', 'u1', 'member', 2)`)).rejects.toThrow(/UNIQUE/)
    // A membership removed and given again, in one batch.
    await client.batch([`delete from member where organization_id = 't1' and user_id = 'u2'`, `insert into member (id, organization_id, user_id, role, created_at) values ('m5', 't1', 'u2', 'owner', 2)`])
    expect((await members(client)).map(row => row.id)).toEqual(['m1', 'm2', 'm5'])
  })

  it('deletes nothing: an existing duplicate stops the migration, its rows untouched', async () => {
    const { client, apply } = await upTo0052()
    await client.execute(`insert into member (id, organization_id, user_id, role, created_at) values ('m1', 't1', 'u1', 'owner', 1), ('m2', 't1', 'u1', 'member', 2)`)
    await expect(apply()).rejects.toThrow(/UNIQUE/)
    expect((await members(client)).map(row => row.id)).toEqual(['m1', 'm2'])
  })
})

describe('0076_counter_orders', () => {
  it('keeps every order as a customer\'s own, takes the old code\'s inserts, and holds the staff member\'s account', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const position = files.indexOf('0076_counter_orders.sql')
    expect(position).toBeGreaterThan(0)
    for (const file of files.slice(0, position)) await applyMigration(client, file)
    const order = (id: string, number: number) => `insert into orders (id, tenant_id, branch_id, customer_id, business_date, pickup_number, order_type, subtotal_minor, total_minor, placed_at, payment_due_at) values ('${id}', 't1', 'b1', 'sokha', '2026-12-31', ${number}, 'pickup', 250, 250, 1, 2)`
    await client.batch([
      `insert into user (id, name, email) values ('sokha', 'Sokha', 'sokha@example.com'), ('dara', 'Dara', 'dara@example.com')`,
      `insert into organization (id, name, slug, created_at) values ('t1', 'Cafe', 'cafe', 1)`,
      `insert into branches (id, tenant_id, name, timezone, created_at) values ('b1', 't1', 'Riverside', 'Asia/Phnom_Penh', 1)`,
      order('before', 1),
    ], 'write')
    await applyMigration(client, files[position]!)
    await client.execute(order('old-code', 2))
    await client.execute(`update orders set placed_by = 'dara' where id = 'old-code'`)
    const rows = await client.execute('select id, customer_id, placed_by, total_minor from orders order by id')
    expect(rows.rows.map(row => ({ ...row }))).toEqual([
      { id: 'before', customer_id: 'sokha', placed_by: null, total_minor: 250 },
      { id: 'old-code', customer_id: 'sokha', placed_by: 'dara', total_minor: 250 },
    ])
    await expect(client.execute(`delete from user where id = 'dara'`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(client.execute(`update orders set placed_by = 'nobody' where id = 'before'`)).rejects.toThrow(/FOREIGN KEY/)
  })
})

describe('0040_order_ready_delivery', () => {
  it('keeps an old subscribed row and a row written by the old code, with no delivery work invented', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const position = files.indexOf('0040_order_ready_delivery.sql')
    expect(position).toBeGreaterThan(0)
    for (const file of files.slice(0, position)) await applyMigration(client, file)
    // A row that exists only to satisfy the foreign keys is not worth building: they are off for this check.
    await client.execute('pragma foreign_keys = off')
    await client.execute(`insert into order_ready_alerts (order_id, tenant_id, link_expires_at, chat_id, subscribed_at) values ('old-order', 'cafe', 1, '777', 2)`)
    await applyMigration(client, files[position]!)
    await client.execute(`insert into order_ready_alerts (order_id, tenant_id, link_expires_at, chat_id) values ('old-writer', 'cafe', 1, '888')`)
    const result = await client.execute('select order_id, chat_id, subscription_id, claim_token, claim_until, attempts, retry_at from order_ready_alerts order by order_id')
    expect(result.rows.map(row => ({ ...row }))).toEqual([
      { order_id: 'old-order', chat_id: '777', subscription_id: null, claim_token: null, claim_until: null, attempts: 0, retry_at: null },
      { order_id: 'old-writer', chat_id: '888', subscription_id: null, claim_token: null, claim_until: null, attempts: 0, retry_at: null },
    ])
  })
})

describe('0039_job_success', () => {
  it('preserves an old cursor without inventing success and keeps old-writer inserts compatible', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const position = files.indexOf('0039_job_success.sql')
    expect(position).toBeGreaterThan(0)
    for (const file of files.slice(0, position)) await applyMigration(client, file)
    await client.execute('insert into job_cursors (job, cursor, updated_at) values (\'existing\', \'cafe-a\', 123)')
    await applyMigration(client, files[position]!)
    await client.execute('insert into job_cursors (job, cursor) values (\'old-worker\', \'cafe-b\')')
    const result = await client.execute('select job, cursor, succeeded_at, processed, failures from job_cursors order by job')
    expect(result.rows.map(row => ({ ...row }))).toEqual([
      { job: 'existing', cursor: 'cafe-a', succeeded_at: null, processed: 0, failures: 0 },
      { job: 'old-worker', cursor: 'cafe-b', succeeded_at: null, processed: 0, failures: 0 },
    ])
  })
})

describe('0011_drop_legacy_menu', () => {
  it('drops the legacy menu tables while they still hold linked rows (foreign keys on, like D1)', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const drop = files.indexOf('0011_drop_legacy_menu.sql')
    expect(drop).toBeGreaterThan(0)
    for (const file of files.slice(0, drop)) await applyMigration(client, file)

    // A category tree, an item in it with an image, a schedule and a variant: every reference.
    await client.batch([
      `insert into legacy_media_assets (id, object_key, mime_type, byte_size) values ('m1', 'menu/a.png', 'image/png', 10)`,
      `insert into legacy_menu_categories (id, name) values ('c1', 'Drinks')`,
      `insert into legacy_menu_categories (id, name, parent_id) values ('c2', 'Tea', 'c1')`,
      `insert into menu_schedules (id, name, days, start_minute, end_minute, time_zone) values ('s1', 'Mornings', 31, 420, 660, 'Asia/Phnom_Penh')`,
      `insert into menu_products (id, category_id, name, price_minor, image_asset_id) values ('p1', 'c2', 'Latte', 350, 'm1')`,
      `insert into product_schedules (product_id, schedule_id) values ('p1', 's1')`,
      `insert into product_variant_groups (id, product_id, name) values ('g1', 'p1', 'Milk')`,
      `insert into product_variant_options (id, group_id, name) values ('o1', 'g1', 'Oat')`,
    ], 'write')

    await applyMigration(client, files[drop]!)

    const { rows } = await client.execute(`select name from sqlite_master where type = 'table' and name in ('legacy_media_assets', 'legacy_menu_categories', 'menu_products', 'menu_schedules', 'product_schedules', 'product_variant_groups', 'product_variant_options')`)
    expect(rows).toEqual([])
    // The migrations after it still apply.
    for (const file of files.slice(drop + 1)) await applyMigration(client, file)
  })
})

describe('0022_notification_rules_server_error', () => {
  it('rebuilds the rules table keeping every rule, then takes the new kind and still refuses an unknown one', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const rebuild = files.indexOf('0022_notification_rules_server_error.sql')
    expect(rebuild).toBeGreaterThan(0)
    for (const file of files.slice(0, rebuild)) await applyMigration(client, file)

    await client.batch([
      `insert into telegram_destinations (id, kind, chat_id, title, status) values ('d1', 'group', '-100', 'Staff', 'connected')`,
      `insert into notification_rules (kind, destination_id, attach_csv) values ('new_order', 'd1', 0)`,
      `insert into notification_rules (kind, destination_id, attach_csv) values ('closing_summary', 'd1', 1)`,
    ], 'write')

    await applyMigration(client, files[rebuild]!)

    const { rows } = await client.execute('select kind, destination_id, attach_csv from notification_rules order by kind')
    expect(rows.map(row => ({ ...row }))).toEqual([
      { kind: 'closing_summary', destination_id: 'd1', attach_csv: 1 },
      { kind: 'new_order', destination_id: 'd1', attach_csv: 0 },
    ])
    await client.execute(`insert into notification_rules (kind, destination_id) values ('server_error', 'd1')`)
    await expect(client.execute(`insert into notification_rules (kind, destination_id) values ('nonsense', 'd1')`)).rejects.toThrow(/CHECK/)
    // A chat's rules still go with it.
    await client.execute(`delete from telegram_destinations where id = 'd1'`)
    expect((await client.execute('select count(*) as n from notification_rules')).rows[0]!.n).toBe(0)
    for (const file of files.slice(rebuild + 1)) await applyMigration(client, file)
  })
})

describe('0024_tenants', () => {
  const TENANT = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'
  const before = async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0024_tenants.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    return { client, files, at }
  }

  it('turns the cafe into tenant "nuk": branches, their staff, owners, and every branch and order row moved with foreign keys on', async () => {
    const { client, files, at } = await before()
    await client.batch([
      `insert into user (id, name, email, role) values ('u-admin', 'Owner', 'owner@example.com', 'admin'), ('u-mgr', 'Mia', 'mia@example.com', 'customer'), ('u-cust', 'Cam', 'cam@example.com', 'customer')`,
      `insert into organization (id, name, slug, created_at, timezone, address, phone, status, version) values ('b1', 'Riverside', 'riverside', 1, 'Asia/Phnom_Penh', '1 River St', '+85512345678', 'active', 3), ('b2', 'Old Market', 'old', 2, 'Asia/Phnom_Penh', null, null, 'archived', 1)`,
      `insert into member (id, organization_id, user_id, role, created_at) values ('m1', 'b1', 'u-mgr', 'manager', 5), ('m2', 'b2', 'u-mgr', 'staff', 6)`,
      `insert into branch_hours (branch_id, weekday, start_minute, end_minute) values ('b1', 1, 420, 1260)`,
      `insert into dining_tables (id, branch_id, label, qr_token_hash) values ('t1', 'b1', 'Table 1', 'hash-1')`,
      `insert into menu_categories (id, name) values ('c1', 'Coffee')`,
      `insert into menu_items (id, category_id, name) values ('i1', 'c1', 'Latte')`,
      `insert into menu_item_variations (id, item_id, combination_key, price_minor, status) values ('v1', 'i1', '', 350, 'active')`,
      `insert into branch_item_states (branch_id, variation_id, sold_out, updated_by) values ('b1', 'v1', 1, 'u-mgr')`,
      `insert into orders (id, branch_id, customer_id, business_date, pickup_number, status, order_type, table_id, table_label, subtotal_minor, total_minor, placed_at, payment_due_at, paid_at) values ('o1', 'b1', 'u-cust', '2026-10-02', 1, 'preparing', 'dine_in', 't1', 'Table 1', 350, 350, 10, 20, 15)`,
      `insert into order_lines (id, order_id, position, item_id, variation_id, item_name, detail, modifiers, unit_price_minor, quantity, total_minor) values ('l1', 'o1', 0, 'i1', 'v1', 'Latte', '', '[]', 350, 1, 350)`,
      `insert into order_events (id, order_id, to_version, actor_id, to_status, at) values ('e1', 'o1', 1, 'u-cust', 'awaiting_payment', 10), ('e2', 'o1', 2, 'u-mgr', 'preparing', 15)`,
      `insert into khqr_charges (id, order_id, branch_id, currency, amount, account_id, merchant_name, qr, md5, bill_number, created_by, created_at, expires_at) values ('k1', 'o1', 'b1', 'USD', 350, 'nuk@aclb', 'NUK', 'qr', 'md5-1', '001', 'u-mgr', 11, 12)`,
      `insert into counter_payments (id, order_id, branch_id, method, amount_minor, khqr_charge_id, collected_by, collected_at) values ('p1', 'o1', 'b1', 'khqr', 350, 'k1', 'u-mgr', 15)`,
    ], 'write')

    await applyMigration(client, files[at]!)
    const all = async (sql: string) => (await client.execute(sql)).rows.map(row => ({ ...row }))

    expect(await all('select id, name, slug, status from organization')).toEqual([{ id: TENANT, name: 'NUK Cafe', slug: 'nuk', status: 'active' }])
    expect(await all('select id, tenant_id, name, timezone, address, phone, status, version from branches order by id')).toEqual([
      { id: 'b1', tenant_id: TENANT, name: 'Riverside', timezone: 'Asia/Phnom_Penh', address: '1 River St', phone: '+85512345678', status: 'active', version: 3 },
      { id: 'b2', tenant_id: TENANT, name: 'Old Market', timezone: 'Asia/Phnom_Penh', address: null, phone: null, status: 'archived', version: 1 },
    ])
    expect(await all('select branch_id, user_id, role from branch_staff order by branch_id')).toEqual([
      { branch_id: 'b1', user_id: 'u-mgr', role: 'manager' },
      { branch_id: 'b2', user_id: 'u-mgr', role: 'staff' },
    ])
    expect(await all('select organization_id, user_id, role from member order by user_id')).toEqual([
      { organization_id: TENANT, user_id: 'u-admin', role: 'owner' },
      { organization_id: TENANT, user_id: 'u-mgr', role: 'member' },
    ])
    expect(await all(`select id, role from user order by id`)).toEqual([
      { id: 'u-admin', role: 'customer' }, { id: 'u-cust', role: 'customer' }, { id: 'u-mgr', role: 'customer' },
    ])
    for (const table of ['branch_hours', 'dining_tables', 'branch_item_states', 'orders', 'order_lines', 'order_events', 'counter_payments', 'khqr_charges']) {
      expect(await all(`select distinct tenant_id from ${table}`), table).toEqual([{ tenant_id: TENANT }])
    }
    expect(await all('select id, khqr_charge_id, branch_id from counter_payments')).toEqual([{ id: 'p1', khqr_charge_id: 'k1', branch_id: 'b1' }])
    expect(await all('select count(*) as n from order_events')).toEqual([{ n: 2 }])
    expect(await all(`select name from pragma_table_info('organization') where name in ('timezone', 'currency', 'address', 'phone')`)).toEqual([])

    // No temporary name is left in any table's definition, and every reference holds.
    expect(await all(`select name from sqlite_master where instr(sql, '__new_') > 0`)).toEqual([])
    expect(await all('pragma foreign_key_check')).toEqual([])
    // The new keys refuse a link into another tenant.
    await client.execute(`insert into organization (id, name, slug, created_at) values ('t2', 'Other', 'other', 1)`)
    await expect(client.execute(`insert into dining_tables (id, tenant_id, branch_id, label, qr_token_hash) values ('t9', 't2', 'b1', 'X', 'hash-9')`)).rejects.toThrow(/FOREIGN KEY/)
    // An order's children still go with it.
    await client.batch(['delete from counter_payments', 'delete from khqr_charges', `delete from orders where id = 'o1'`], 'write')
    expect(await all('select count(*) as n from order_lines')).toEqual([{ n: 0 }])

    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })

  it('creates no tenant in an empty database, and takes another slug when "nuk" is taken', async () => {
    const empty = await before()
    await applyMigration(empty.client, empty.files[empty.at]!)
    expect((await empty.client.execute('select count(*) as n from organization')).rows[0]!.n).toBe(0)

    const taken = await before()
    await taken.client.execute(`insert into organization (id, name, slug, created_at, timezone) values ('b1', 'NUK', 'nuk', 1, 'Asia/Phnom_Penh')`)
    await applyMigration(taken.client, taken.files[taken.at]!)
    expect((await taken.client.execute('select slug from organization')).rows.map(r => r.slug)).toEqual(['nuk-cafe'])
  })
})

describe('0025_menu_tenants', () => {
  const TENANT = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'
  const MENU_TABLES = ['menu_categories', 'menu_option_sets', 'menu_option_values', 'menu_modifier_groups', 'menu_modifiers', 'menu_items', 'menu_item_option_sets',
    'menu_item_variations', 'menu_variation_option_values', 'menu_item_modifier_groups', 'menu_item_modifier_prices', 'menu_availability_rules',
    'menu_availability_windows', 'menu_item_availability', 'menu_category_availability', 'branch_item_states', 'media_assets']
  const before = async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0025_menu_tenants.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    return { client, files, at }
  }

  it('gives every menu row and upload the tenant, keeps every link, and refuses links into another tenant', async () => {
    const { client, files, at } = await before()
    await client.batch([
      `insert into organization (id, name, slug, created_at, status, version) values ('${TENANT}', 'NUK Cafe', 'nuk', 1, 'active', 1)`,
      `insert into branches (id, tenant_id, name, timezone) values ('b1', '${TENANT}', 'Riverside', 'Asia/Phnom_Penh')`,
      `insert into media_assets (id, object_key, mime_type, byte_size, sha256, state) values ('a1', 'menu/a1.webp', 'image/webp', 10, 'sha', 'attached')`,
      `insert into menu_option_sets (id, name) values ('s1', 'Size')`,
      `insert into menu_option_values (id, set_id, name) values ('ov1', 's1', 'Large')`,
      `insert into menu_modifier_groups (id, name) values ('g1', 'Milk')`,
      `insert into menu_modifiers (id, group_id, name, price_delta_minor) values ('m1', 'g1', 'Oat', 50)`,
      `insert into menu_availability_rules (id, name) values ('r1', 'Breakfast')`,
      `insert into menu_availability_windows (rule_id, weekday, start_minute, end_minute) values ('r1', 1, 420, 660)`,
      // A sub-category before its parent in table order: the copy puts the parent first.
      `insert into menu_categories (id, parent_id, name, sort_order) values ('c1', null, 'Drinks', 1)`,
      `insert into menu_categories (id, parent_id, name, sort_order) values ('c2', 'c1', 'Coffee', 1)`,
      `insert into menu_category_availability (category_id, rule_id) values ('c2', 'r1')`,
      `insert into menu_items (id, category_id, name, image_asset_id, status) values ('i1', 'c2', 'Latte', 'a1', 'active')`,
      `insert into menu_item_option_sets (item_id, set_id, sort_order) values ('i1', 's1', 1)`,
      `insert into menu_item_variations (id, item_id, combination_key, price_minor, status) values ('v1', 'i1', 'ov1', 350, 'active')`,
      `insert into menu_variation_option_values (variation_id, value_id) values ('v1', 'ov1')`,
      `insert into menu_item_modifier_groups (item_id, group_id, sort_order) values ('i1', 'g1', 1)`,
      `insert into menu_item_modifier_prices (item_id, modifier_id, price_delta_minor) values ('i1', 'm1', 75)`,
      `insert into menu_item_availability (item_id, rule_id) values ('i1', 'r1')`,
      `insert into branch_item_states (tenant_id, branch_id, variation_id, sold_out, updated_by) values ('${TENANT}', 'b1', 'v1', 1, 'u1')`,
    ], 'write')

    await applyMigration(client, files[at]!)
    const all = async (sql: string) => (await client.execute(sql)).rows.map(row => ({ ...row }))

    for (const table of MENU_TABLES) {
      expect(await all(`select distinct tenant_id from ${table}`), table).toEqual([{ tenant_id: TENANT }])
    }
    expect(await all('select id, parent_id from menu_categories order by id')).toEqual([{ id: 'c1', parent_id: null }, { id: 'c2', parent_id: 'c1' }])
    expect(await all('select id, image_asset_id, category_id from menu_items')).toEqual([{ id: 'i1', image_asset_id: 'a1', category_id: 'c2' }])
    expect(await all('select object_key, state from media_assets')).toEqual([{ object_key: 'menu/a1.webp', state: 'attached' }])
    expect(await all('select item_id, modifier_id, price_delta_minor from menu_item_modifier_prices')).toEqual([{ item_id: 'i1', modifier_id: 'm1', price_delta_minor: 75 }])
    expect(await all(`select name from sqlite_master where instr(sql, '__new_') > 0`)).toEqual([])
    expect(await all('pragma foreign_key_check')).toEqual([])

    // Another tenant can't link to this menu, and its names don't clash with this one's.
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t2', 'Other', 'other', 2)`,
      `insert into menu_option_sets (id, tenant_id, name) values ('s2', 't2', 'Size')`,
      `insert into menu_categories (id, tenant_id, name) values ('c9', 't2', 'Drinks')`,
      `insert into branches (id, tenant_id, name, timezone) values ('b9', 't2', 'Other branch', 'Asia/Phnom_Penh')`,
    ], 'write')
    for (const sql of [
      `insert into menu_categories (id, tenant_id, parent_id, name) values ('c8', 't2', 'c1', 'Tea')`,
      `insert into menu_items (id, tenant_id, category_id, name) values ('i9', 't2', 'c2', 'Tea')`,
      `insert into menu_option_values (id, tenant_id, set_id, name) values ('ov9', 't2', 's1', 'Small')`,
      `insert into menu_item_option_sets (tenant_id, item_id, set_id, sort_order) values ('t2', 'i1', 's2', 2)`,
      `insert into menu_item_option_sets (tenant_id, item_id, set_id, sort_order) values ('${TENANT}', 'i1', 's2', 2)`,
      `insert into branch_item_states (tenant_id, branch_id, variation_id, sold_out, updated_by) values ('t2', 'b9', 'v1', 1, 'u1')`,
    ]) await expect(client.execute(sql), sql).rejects.toThrow(/FOREIGN KEY/)
    // The same name in one tenant still clashes.
    await expect(client.execute(`insert into menu_option_sets (id, tenant_id, name) values ('s3', '${TENANT}', 'size')`)).rejects.toThrow(/UNIQUE/)

    // An item's links and versions still go with it, and a version's sold-out rows with the version.
    await client.execute(`delete from menu_items where id = 'i1'`)
    for (const table of ['menu_item_option_sets', 'menu_item_variations', 'menu_variation_option_values', 'menu_item_modifier_groups', 'menu_item_modifier_prices', 'menu_item_availability', 'branch_item_states']) {
      expect(await all(`select count(*) as n from ${table}`), table).toEqual([{ n: 0 }])
    }
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })

  it('leaves an empty database without a tenant', async () => {
    const { client, files, at } = await before()
    await applyMigration(client, files[at]!)
    expect((await client.execute('select count(*) as n from organization')).rows[0]!.n).toBe(0)
  })
})

describe('0026_tenant_settings', () => {
  const TENANT = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'
  const before = async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0026_tenant_settings.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    return { client, files, at }
  }

  it('gives profiles, the KHQR settings and the riel rates the tenant, and makes member codes unique per tenant', async () => {
    const { client, files, at } = await before()
    await client.batch([
      `insert into organization (id, name, slug, created_at, status, version) values ('${TENANT}', 'NUK Cafe', 'nuk', 1, 'active', 1)`,
      `insert into user (id, name, email, role) values ('u1', 'Dara', 'dara@example.com', 'customer'), ('u2', 'Mia', 'mia@example.com', 'customer')`,
      `insert into customer_profiles (user_id, member_code, phone, marketing_opt_in) values ('u1', 'AAAA-BBBB', '+85512345678', 1), ('u2', 'CCCC-DDDD', null, 0)`,
      `insert into khqr_settings (id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values ('default', 1, 'nuk@aclb', 'NUK', 'Phnom Penh', 'USD,KHR', 3, 'u2', 5)`,
      `insert into exchange_rates (id, currency, per_usd, effective_from, set_by) values ('r1', 'KHR', 4100, 10, 'u2')`,
    ], 'write')

    await applyMigration(client, files[at]!)
    const all = async (sql: string) => (await client.execute(sql)).rows.map(row => ({ ...row }))

    expect(await all('select tenant_id, user_id, member_code, phone, marketing_opt_in from customer_profiles order by user_id')).toEqual([
      { tenant_id: TENANT, user_id: 'u1', member_code: 'AAAA-BBBB', phone: '+85512345678', marketing_opt_in: 1 },
      { tenant_id: TENANT, user_id: 'u2', member_code: 'CCCC-DDDD', phone: null, marketing_opt_in: 0 },
    ])
    expect(await all('select tenant_id, account_id, currencies, version from khqr_settings')).toEqual([{ tenant_id: TENANT, account_id: 'nuk@aclb', currencies: 'USD,KHR', version: 3 }])
    expect(await all('select id, tenant_id, per_usd from exchange_rates')).toEqual([{ id: 'r1', tenant_id: TENANT, per_usd: 4100 }])
    expect(await all(`select name from sqlite_master where instr(sql, '__new_') > 0`)).toEqual([])
    expect(await all('pragma foreign_key_check')).toEqual([])

    // Another tenant: its own profile for the same account, the same member code, its own settings.
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t2', 'Other', 'other', 2)`,
      `insert into customer_profiles (tenant_id, user_id, member_code) values ('t2', 'u1', 'AAAA-BBBB')`,
      `insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, updated_by, updated_at) values ('t2', 0, 'other@aclb', 'Other', 'Siem Reap', 'USD', 'u1', 6)`,
    ], 'write')
    // Within one tenant a member code and a profile per account stay unique.
    await client.execute(`insert into user (id, name, email, role) values ('u3', 'Sok', 'sok@example.com', 'customer')`)
    await expect(client.execute(`insert into customer_profiles (tenant_id, user_id, member_code) values ('${TENANT}', 'u3', 'AAAA-BBBB')`)).rejects.toThrow(/UNIQUE/)
    await expect(client.execute(`insert into customer_profiles (tenant_id, user_id, member_code) values ('${TENANT}', 'u1', 'EEEE-FFFF')`)).rejects.toThrow(/UNIQUE/)
    await expect(client.execute(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, updated_by, updated_at) values ('t2', 1, 'x', 'x', 'x', 'USD', 'u1', 7)`)).rejects.toThrow(/UNIQUE/)
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })

  it('leaves an empty database without a tenant', async () => {
    const { client, files, at } = await before()
    await applyMigration(client, files[at]!)
    expect((await client.execute('select count(*) as n from organization')).rows[0]!.n).toBe(0)
  })
})

describe('0027_telegram_tenants', () => {
  const TENANT = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'
  const before = async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0027_telegram_tenants.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    return { client, files, at }
  }

  it('gives chats, links, rules and deliveries the tenant, keeps their links, and names the tenant on the orders\' outbox events', async () => {
    const { client, files, at } = await before()
    await client.batch([
      `insert into organization (id, name, slug, created_at, status, version) values ('${TENANT}', 'NUK Cafe', 'nuk', 1, 'active', 1)`,
      `insert into user (id, name, email, role) values ('u1', 'Owner', 'owner@example.com', 'customer')`,
      `insert into telegram_destinations (id, chat_id, kind, title, status, connected_by) values ('d1', '-100', 'group', 'Staff', 'connected', 'u1')`,
      `insert into telegram_links (id, code_hash, kind, status, created_by, expires_at, chat_id, destination_id) values ('l1', 'h1', 'group', 'connected', 'u1', 10, '-100', 'd1')`,
      `insert into notification_rules (kind, destination_id, attach_csv) values ('new_order', 'd1', 0)`,
      `insert into notification_deliveries (id, kind, destination_id, dedupe_key, subject, message, status) values ('n1', 'new_order', 'd1', 'new_order:o1', 'New order', '{"html":"x"}', 'sent')`,
      `insert into outbox_messages (id, kind, payload) values ('m1', 'orders.placed', '{"orderId":"o1"}'), ('m2', 'mail.verify-email', '{"to":"a@example.com"}')`,
    ], 'write')

    await applyMigration(client, files[at]!)
    const all = async (sql: string) => (await client.execute(sql)).rows.map(row => ({ ...row }))

    for (const table of ['telegram_destinations', 'telegram_links', 'notification_rules', 'notification_deliveries']) {
      expect(await all(`select distinct tenant_id from ${table}`), table).toEqual([{ tenant_id: TENANT }])
    }
    expect(await all('select destination_id from telegram_links')).toEqual([{ destination_id: 'd1' }])
    expect(await all('select id, tenant_id from outbox_messages order by id')).toEqual([{ id: 'm1', tenant_id: TENANT }, { id: 'm2', tenant_id: null }])
    expect(await all(`select name from sqlite_master where instr(sql, '__new_') > 0`)).toEqual([])
    expect(await all('pragma foreign_key_check')).toEqual([])

    // Another tenant can connect the same chat, and can't point at our chat.
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t2', 'Other', 'other', 2)`,
      `insert into telegram_destinations (id, tenant_id, chat_id, kind, title) values ('d2', 't2', '-100', 'group', 'Staff')`,
    ], 'write')
    await expect(client.execute(`insert into notification_rules (tenant_id, kind, destination_id) values ('t2', 'payment', 'd1')`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(client.execute(`insert into notification_deliveries (id, tenant_id, kind, destination_id, dedupe_key, subject, message) values ('n2', 't2', 'payment', 'd1', 'k', 's', '{}')`)).rejects.toThrow(/FOREIGN KEY/)
    await expect(client.execute(`insert into telegram_destinations (id, tenant_id, chat_id, kind, title) values ('d3', 't2', '-100', 'group', 'Again')`)).rejects.toThrow(/UNIQUE/)
    // A chat's rules still go with it.
    await client.execute(`delete from notification_deliveries`)
    await client.execute(`update telegram_links set destination_id = null`)
    await client.execute(`delete from telegram_destinations where id = 'd1'`)
    expect(await all('select count(*) as n from notification_rules')).toEqual([{ n: 0 }])
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })

  it('leaves an empty database without a tenant', async () => {
    const { client, files, at } = await before()
    await applyMigration(client, files[at]!)
    expect((await client.execute('select count(*) as n from organization')).rows[0]!.n).toBe(0)
  })
})

describe('0028_platform_tenants', () => {
  const TENANT = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'
  const before = async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0028_platform_tenants.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    return { client, files, at }
  }

  it('gives idempotency keys, assistant usage, the sample-data run and audit events the tenant, and scopes keys and runs by it', async () => {
    const { client, files, at } = await before()
    await client.batch([
      `insert into organization (id, name, slug, created_at, status, version) values ('${TENANT}', 'NUK Cafe', 'nuk', 1, 'active', 1)`,
      `insert into user (id, name, email, role) values ('u1', 'Owner', 'owner@example.com', 'customer')`,
      `insert into idempotency_keys (id, actor_id, operation, key, request_hash, response, expires_at) values ('k1', 'u1', 'orders.place', 'key-1', 'h', '{}', 10)`,
      `insert into assistant_usage (id, user_id, day, feature, provider, model) values ('a1', 'u1', '2026-10-03', 'chat', 'openai', 'm')`,
      `insert into sample_data_runs (id, size, started_by, started_at) values ('menu', 'small', 'u1', 1)`,
      `insert into audit_events (id, actor_id, action, target_type) values ('e1', 'u1', 'menu.item.update', 'menu_item'), ('e2', null, 'orders.order.expire', 'order')`,
    ], 'write')

    await applyMigration(client, files[at]!)
    const all = async (sql: string) => (await client.execute(sql)).rows.map(row => ({ ...row }))

    for (const table of ['idempotency_keys', 'assistant_usage', 'sample_data_runs', 'audit_events']) {
      expect(await all(`select distinct tenant_id from ${table}`), table).toEqual([{ tenant_id: TENANT }])
    }
    expect(await all('select id, key, response from idempotency_keys')).toEqual([{ id: 'k1', key: 'key-1', response: '{}' }])
    expect(await all(`select name from sqlite_master where instr(sql, '__new_') > 0`)).toEqual([])
    expect(await all('pragma foreign_key_check')).toEqual([])

    // Another tenant may use the same key and its own sample-data run; the same tenant may not.
    await client.execute(`insert into organization (id, name, slug, created_at) values ('t2', 'Other', 'other', 2)`)
    await client.batch([
      `insert into idempotency_keys (id, tenant_id, actor_id, operation, key, request_hash, expires_at) values ('k2', 't2', 'u1', 'orders.place', 'key-1', 'h', 10)`,
      `insert into sample_data_runs (tenant_id, id, size, started_by, started_at) values ('t2', 'menu', 'large', 'u1', 2)`,
    ], 'write')
    await expect(client.execute(`insert into idempotency_keys (id, tenant_id, actor_id, operation, key, request_hash, expires_at) values ('k3', '${TENANT}', 'u1', 'orders.place', 'key-1', 'h', 10)`)).rejects.toThrow(/UNIQUE/)
    await expect(client.execute(`insert into sample_data_runs (tenant_id, id, size, started_by, started_at) values ('${TENANT}', 'menu', 'large', 'u1', 2)`)).rejects.toThrow(/UNIQUE/)
    await expect(client.execute(`insert into assistant_usage (id, tenant_id, user_id, day, feature, provider, model) values ('a2', 'nope', 'u1', '2026-10-03', 'chat', 'openai', 'm')`)).rejects.toThrow(/FOREIGN KEY/)
    // Usage still goes with its account.
    await client.execute(`delete from user where id = 'u1'`)
    expect(await all('select count(*) as n from assistant_usage')).toEqual([{ n: 0 }])
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })

  it('leaves an empty database without a tenant', async () => {
    const { client, files, at } = await before()
    await applyMigration(client, files[at]!)
    expect((await client.execute('select count(*) as n from organization')).rows[0]!.n).toBe(0)
  })
})

describe('0029_nuk_address', () => {
  const TENANT = '01a0fdb3-d860-7284-bc6b-2f8ab7a1d6cd'

  async function upTo0029() {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0029_nuk_address.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    return { client, apply: () => applyMigration(client, files[at]!) }
  }
  const slugs = async (client: Awaited<ReturnType<typeof createTestClient>>) =>
    (await client.execute('select id, slug from organization order by id')).rows.map(row => ({ ...row }))

  it('gives NUK Cafe the address "nuk" when 0024 named it "nuk-cafe" and "nuk" is free', async () => {
    const { client, apply } = await upTo0029()
    await client.execute(`insert into organization (id, name, slug, created_at) values ('${TENANT}', 'NUK Cafe', 'nuk-cafe', 1)`)
    await apply()
    expect(await slugs(client)).toEqual([{ id: TENANT, slug: 'nuk' }])
  })

  it('changes nothing when "nuk" is taken, already right, or the database is empty', async () => {
    const taken = await upTo0029()
    await taken.client.execute(`insert into organization (id, name, slug, created_at) values ('${TENANT}', 'NUK Cafe', 'nuk-cafe', 1)`)
    await taken.client.execute(`insert into organization (id, name, slug, created_at) values ('t2', 'Other', 'nuk', 1)`)
    await taken.apply()
    expect(await slugs(taken.client)).toEqual([{ id: TENANT, slug: 'nuk-cafe' }, { id: 't2', slug: 'nuk' }])

    const right = await upTo0029()
    await right.client.execute(`insert into organization (id, name, slug, created_at) values ('${TENANT}', 'NUK Cafe', 'nuk', 1)`)
    await right.apply()
    expect(await slugs(right.client)).toEqual([{ id: TENANT, slug: 'nuk' }])

    const empty = await upTo0029()
    await empty.apply()
    expect(await slugs(empty.client)).toEqual([])
  })
})

describe('0030_platform_console', () => {
  it('puts every cafe\'s current address in the address history', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0030_platform_console.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.execute(`insert into organization (id, name, slug, created_at) values ('t1', 'NUK Cafe', 'nuk', 1), ('t2', 'Brown Bean', 'brown-bean', 2)`)
    await applyMigration(client, files[at]!)
    const rows = (await client.execute('select slug, tenant_id from tenant_slugs order by slug')).rows.map(row => ({ ...row }))
    expect(rows).toEqual([{ slug: 'brown-bean', tenant_id: 't2' }, { slug: 'nuk', tenant_id: 't1' }])
    // The address is the key: a second cafe can't take it.
    await expect(client.execute(`insert into tenant_slugs (slug, tenant_id) values ('nuk', 't2')`)).rejects.toThrow(/UNIQUE/)
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })
})

describe('0059_custom_looks', () => {
  it('keeps every placed table with its built-in look through the rebuild, then enforces the look rules', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0059_custom_looks.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t1', 'NUK Cafe', 'nuk', 1), ('t2', 'Brown Bean', 'brown-bean', 1)`,
      `insert into branches (id, tenant_id, name, timezone) values ('b1', 't1', 'Riverside', 'Asia/Phnom_Penh')`,
      `insert into dining_tables (id, tenant_id, branch_id, label, qr_token_hash) values ('d1', 't1', 'b1', 'T1', 'h1'), ('d2', 't1', 'b1', 'T2', 'h2'), ('d3', 't1', 'b1', 'T3', 'h3')`,
      `insert into branch_layouts (tenant_id, branch_id) values ('t1', 'b1')`,
      `insert into branch_layout_floors (tenant_id, branch_id, id, position, name, height_cm, has_roof, geometry) values ('t1', 'b1', 'ground', 0, 'Ground', 300, 1, '{}')`,
      `insert into branch_layout_placements (table_id, tenant_id, branch_id, floor_id, x_cm, y_cm, rotation, width_cm, depth_cm, look) values ('d1', 't1', 'b1', 'ground', 100, 200, 90, 80, 80, 'round-cafe'), ('d2', 't1', 'b1', 'ground', 300, 200, 0, 140, 75, 'green-booth')`,
    ])
    await applyMigration(client, files[at]!)
    const rows = (await client.execute('select table_id, floor_id, x_cm, y_cm, rotation, width_cm, depth_cm, look, custom_look_id from branch_layout_placements order by table_id')).rows.map(row => ({ ...row }))
    expect(rows).toEqual([
      { table_id: 'd1', floor_id: 'ground', x_cm: 100, y_cm: 200, rotation: 90, width_cm: 80, depth_cm: 80, look: 'round-cafe', custom_look_id: null },
      { table_id: 'd2', floor_id: 'ground', x_cm: 300, y_cm: 200, rotation: 0, width_cm: 140, depth_cm: 75, look: 'green-booth', custom_look_id: null },
    ])

    const look = (id: string, tenant: string) => `insert into custom_furniture_looks (id, tenant_id, name, shape, base, chair, finishes, default_width_cm, default_depth_cm) values ('${id}', '${tenant}', 'Walnut long', 'rect', 'legs', 'none', '{}', 160, 80)`
    await client.batch([look('ours', 't1'), look('theirs', 't2')])
    const place = (looks: string) => client.execute(`insert into branch_layout_placements (table_id, tenant_id, branch_id, floor_id, x_cm, y_cm, rotation, width_cm, depth_cm, look, custom_look_id) values ('d3', 't1', 'b1', 'ground', 0, 0, 0, 80, 80, ${looks})`)
    // Exactly one of the two; a custom look of the same cafe only; a look in use stays.
    await expect(place(`'round-cafe', 'ours'`)).rejects.toThrow(/CHECK/)
    await expect(place(`null, null`)).rejects.toThrow(/CHECK/)
    await expect(place(`null, 'theirs'`)).rejects.toThrow(/FOREIGN KEY/)
    await place(`null, 'ours'`)
    await expect(client.execute(`delete from custom_furniture_looks where id = 'ours'`)).rejects.toThrow(/FOREIGN KEY/)
    // The rebuilt table kept its other rules: a table once, and its floor's cascade.
    await expect(client.execute(`insert into branch_layout_placements (table_id, tenant_id, branch_id, floor_id, x_cm, y_cm, rotation, width_cm, depth_cm, look) values ('d1', 't1', 'b1', 'ground', 0, 0, 0, 80, 80, 'communal')`)).rejects.toThrow(/UNIQUE|PRIMARY/)
    await client.execute(`delete from branch_layout_floors where id = 'ground'`)
    expect((await client.execute('select count(*) as n from branch_layout_placements')).rows[0]!.n).toBe(0)
    await client.execute(`delete from custom_furniture_looks where id = 'ours'`)
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })
})

describe('0061_item_looks', () => {
  it('adds item looks next to saved layouts, and enforces a use\'s cafe, kind, count and floor', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0061_item_looks.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t1', 'NUK Cafe', 'nuk', 1), ('t2', 'Brown Bean', 'brown-bean', 1)`,
      `insert into branches (id, tenant_id, name, timezone) values ('b1', 't1', 'Riverside', 'Asia/Phnom_Penh')`,
      `insert into branch_layouts (tenant_id, branch_id) values ('t1', 'b1')`,
      `insert into branch_layout_floors (tenant_id, branch_id, id, position, name, height_cm, has_roof, geometry) values ('t1', 'b1', 'ground', 0, 'Ground', 300, 1, '{"items":[]}')`,
    ])
    await applyMigration(client, files[at]!)
    // The saved floor is untouched; it uses no item look yet.
    expect((await client.execute('select geometry from branch_layout_floors')).rows[0]!.geometry).toBe('{"items":[]}')

    const look = (id: string, tenant: string, name = 'Walnut chair') => `insert into custom_item_looks (id, tenant_id, name, kind, finishes, default_width_cm, default_depth_cm) values ('${id}', '${tenant}', '${name}', 'cafe-chair', '{}', 46, 52)`
    await client.batch([look('ours', 't1'), look('theirs', 't2')])
    await expect(client.execute(look('again', 't1', 'WALNUT CHAIR'))).rejects.toThrow(/UNIQUE/)
    await expect(client.execute(`insert into custom_item_looks (id, tenant_id, name, kind, finishes, default_width_cm, default_depth_cm) values ('big', 't1', 'Big', 'plant', '{}', 2001, 50)`)).rejects.toThrow(/CHECK/)
    const use = (lookId: string, kind = 'cafe-chair', pieces = 2) => client.execute(`insert into branch_layout_item_looks (tenant_id, branch_id, floor_id, look_id, kind, pieces) values ('t1', 'b1', 'ground', '${lookId}', '${kind}', ${pieces})`)
    // Our cafe's look, of its own kind, 1 to 200 pieces; a look in use stays; the floor takes its uses.
    await expect(use('theirs')).rejects.toThrow(/FOREIGN KEY/)
    await expect(use('ours', 'bar-stool')).rejects.toThrow(/FOREIGN KEY/)
    await expect(use('ours', 'cafe-chair', 0)).rejects.toThrow(/CHECK/)
    await use('ours')
    await expect(client.execute(`delete from custom_item_looks where id = 'ours'`)).rejects.toThrow(/FOREIGN KEY/)
    await client.execute(`delete from branch_layout_floors where id = 'ground'`)
    expect((await client.execute('select count(*) as n from branch_layout_item_looks')).rows[0]!.n).toBe(0)
    await client.execute(`delete from custom_item_looks where id = 'ours'`)
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })
})

describe('0062_item_look_heights', () => {
  it('adds a look\'s height in place: saved looks and their uses stay, null is the kind\'s default, the bound is checked', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0062_item_look_heights.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t1', 'NUK Cafe', 'nuk', 1)`,
      `insert into branches (id, tenant_id, name, timezone) values ('b1', 't1', 'Riverside', 'Asia/Phnom_Penh')`,
      `insert into branch_layouts (tenant_id, branch_id) values ('t1', 'b1')`,
      `insert into branch_layout_floors (tenant_id, branch_id, id, position, name, height_cm, has_roof, geometry) values ('t1', 'b1', 'ground', 0, 'Ground', 300, 1, '{"items":[]}')`,
      `insert into custom_item_looks (id, tenant_id, name, kind, finishes, default_width_cm, default_depth_cm) values ('ours', 't1', 'Walnut chair', 'cafe-chair', '{}', 46, 52)`,
      `insert into branch_layout_item_looks (tenant_id, branch_id, floor_id, look_id, kind, pieces) values ('t1', 'b1', 'ground', 'ours', 'cafe-chair', 2)`,
    ])
    await applyMigration(client, files[at]!)
    // Not rebuilt: the look, its use and the use's foreign key are as they were.
    expect((await client.execute(`select name, default_height_cm from custom_item_looks`)).rows).toMatchObject([{ name: 'Walnut chair', default_height_cm: null }])
    expect((await client.execute('select pieces from branch_layout_item_looks')).rows).toMatchObject([{ pieces: 2 }])
    await expect(client.execute(`delete from custom_item_looks where id = 'ours'`)).rejects.toThrow(/FOREIGN KEY/)
    const height = (value: number) => client.execute(`update custom_item_looks set default_height_cm = ${value} where id = 'ours'`)
    await expect(height(19)).rejects.toThrow(/CHECK/)
    await expect(height(301)).rejects.toThrow(/CHECK/)
    await height(105)
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })
})

describe('0063_layout_scene', () => {
  it('adds the scene in place: a saved layout keeps its version and floors (their parent is not rebuilt), with no scene', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0063_layout_scene.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    await client.batch([
      `insert into organization (id, name, slug, created_at) values ('t1', 'NUK Cafe', 'nuk', 1)`,
      `insert into branches (id, tenant_id, name, timezone) values ('b1', 't1', 'Riverside', 'Asia/Phnom_Penh')`,
      `insert into branch_layouts (tenant_id, branch_id, version) values ('t1', 'b1', 7)`,
      `insert into branch_layout_floors (tenant_id, branch_id, id, position, name, height_cm, has_roof, geometry) values ('t1', 'b1', 'ground', 0, 'Ground', 300, 1, '{"items":[]}')`,
    ])
    await applyMigration(client, files[at]!)
    expect((await client.execute('select version, scene from branch_layouts')).rows).toMatchObject([{ version: 7, scene: null }])
    expect((await client.execute('select name from branch_layout_floors')).rows).toMatchObject([{ name: 'Ground' }])
    await client.execute(`update branch_layouts set scene = '{"preset":"neighborhood-lane"}'`)
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })
})

describe('0075_cafe_plans', () => {
  it('gives every cafe there is Business until the end of 2027 with 7 extra branches, and keeps what else it finds', async () => {
    const client = await createTestClient()
    const files = migrationFiles()
    const at = files.indexOf('0075_cafe_plans.sql')
    expect(at).toBeGreaterThan(0)
    for (const file of files.slice(0, at)) await applyMigration(client, file)
    const audit = (id: string, action: string) => `insert into audit_events (id, tenant_id, action, target_type, target_id, at) values ('${id}', 't1', '${action}', 'tenant', 't1', 1)`
    await client.batch([
      `insert into organization (id, name, slug, status, created_at) values ('t1', 'NUK Cafe', 'nuk', 'active', 1)`,
      // Paused, and one from before `status` existed: a plan too.
      `insert into organization (id, name, slug, status, created_at) values ('t2', 'Brown Bean', 'brown-bean', 'suspended', 1)`,
      `insert into organization (id, name, slug, status, created_at) values ('t3', 'Old Cafe', 'old-cafe', null, 1)`,
      audit('a1', 'tenant.suspend'),
    ])
    await applyMigration(client, files[at]!)

    const plans = await client.execute('select tenant_id, plan, paid_until, extra_branches, version, updated_by from tenant_plans order by tenant_id')
    const business = { plan: 'business', paid_until: '2027-12-31', extra_branches: 7, version: 1, updated_by: null }
    expect(plans.rows.map(row => ({ ...row }))).toEqual(['t1', 't2', 't3'].map(tenant_id => ({ tenant_id, ...business })))
    expect((await client.execute('select count(*) as n from organization')).rows[0]!.n).toBe(3)

    // Activity's index holds the new action as well as the old ones.
    await client.execute(audit('a2', 'tenant.plan.change'))
    const index = (await client.execute(`select sql from sqlite_master where name = 'audit_events_platform_idx'`)).rows[0]!.sql
    expect(index).toContain(`'tenant.plan.change'`)
    expect((await client.execute(`select id from audit_events indexed by audit_events_platform_idx where ${String(index).split(' WHERE ')[1]} order by id`)).rows.map(row => row.id)).toEqual(['a1', 'a2'])
    expect((await client.execute('pragma foreign_key_check')).rows).toEqual([])
    for (const file of files.slice(at + 1)) await applyMigration(client, file)
  })
})
