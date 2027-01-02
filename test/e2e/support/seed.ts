import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { and, eq } from 'drizzle-orm'
import { branches, member, organization, user } from '../../../server/db/tables'
import { createTable, saveLayout, updateBranchSettings } from '../../../server/features/branches'
import { fromV1 } from '../../../shared/contracts/shop-layout'
import type { Actor } from '../../../server/features/identity'
import { createStaff } from '../../../server/features/identity'
import { createCategory, createItem, createPromotion, publishItem } from '../../../server/features/menu'
import { uploadPhoto } from '../../../server/features/media'
import { saveBakongToken } from '../../../server/features/orders'
import { updateStampCard } from '../../../server/features/stamps'
import { loadSampleMenuStep } from '../../../server/features/sample-data'
import { createTestAuth } from '../../../server/tests/support/auth'
import { applyMigration, createAdmin, ensureTenant, insertBranch, migrationFiles, setPlan, TEST_TENANT } from '../../../server/tests/support/db'
import type { Db } from '../../../server/utils/batch'

/**
 * The e2e server's own database (D95): the customer site renders on the server, so its tests need
 * real data, not browser mocks. Rebuilt from the checked-in migrations before every run and filled
 * through the real services, with the Standard sample menu (D94), so tests read the same catalog an
 * admin loads: one branch always open, one with no hours (closed), and a table in each; and
 * customer accounts for the account pages (step 5.2), one per test that changes its account.
 * The admin tests don't use it (the admin renders in the browser, against `mockApi`).
 */

export interface ShopSeed {
  /** Always open ("Riverside"): the first branch by name, the one the menu shows by default. */
  openBranchId: string
  /** No opening hours ("Zeta Kiosk"): closed. */
  closedBranchId: string
  /**
   * Open around the clock ("Zulu Pop-up", last by name), for pausing online orders (D199): no other
   * file orders there, so a pause never stops theirs.
   */
  popupBranchId: string
  /** QR tokens of table T01 at Riverside and K01 at Zeta Kiosk. */
  openTableToken: string
  closedTableToken: string
  /** The database file, for reading the account emails the server queued (the outbox). */
  dbFile: string
  /**
   * Customers: verified, not verified yet, one whose password a test resets, and for checkout
   * (D100) three verified shoppers and one unverified (each test places its own orders: one
   * customer may have 2 unpaid at a time). Tests that change a customer (verify, reset) own it:
   * files run in any order, so no other file may rely on its state (`apiUnverified` is
   * shop-orders-api's, since shop-account verifies `unverified`).
   */
  customers: Record<'verified' | 'applicant' | 'unverified' | 'reset' | 'shopperA' | 'shopperB' | 'shopperC' | 'shopperUnverified' | 'apiUnverified' | 'counterCustomer' | 'counterShopperA' | 'counterShopperB' | 'cashier' | 'tracker' | 'followerA' | 'followerB' | 'followerC' | 'followerD' | 'a11yGuest' | 'tableGuest' | 'cafeHopper' | 'beanOwner' | 'layoutOwner' | 'guestLinker' | 'budgetShopper' | 'leaver' | 'temporaryStaff' | 'manager' | 'popupManager' | 'twoStepCashier', SeedCustomer>
  /** NUK Cafe's owner, for the order refund HTTP checks. */
  owner: SeedCustomer
  /** A second table at Riverside (T02), for tests that archive it. */
  spareTableToken: string
  /**
   * Another cafe (D141), `/c/brown-bean`: one branch open around the clock, one item and a table,
   * for the tests that check each cafe's address shows only its own.
   */
  secondCafe: { id: string, slug: string, name: string, branchId: string, itemName: string, tableToken: string, promotionId: string }
  /**
   * A cafe for the shop designer's browser tests (D273, shop-designer.test.ts) and nothing else:
   * `/c/layout-lab`, owned by `layoutOwner`. "Lab Floor" has tables L1–L3; "Lab Annex" has A1.
   * Neither has a layout until the tests save one.
   */
  layoutLab: { slug: string, branchId: string, annexBranchId: string }
  /** A cafe for the default branch's test (D315, shop-checkout.test.ts) and nothing else: "Bean Street", open around the clock. The test adds "Airport". */
  twoDoors: { id: string, slug: string, branchId: string, itemName: string }
  /** A cafe whose web address changes while its pages are open (cafe-moved.test.ts, D142) and nothing else. */
  movingCafe: SmallCafe
  /** A cafe that is paused and resumed while its pages are open (cafe-paused.test.ts) and nothing else. */
  restingCafe: SmallCafe
  /** A Business cafe whose plan ends while its pages are open (plan-locks.test.ts, D328) and nothing else. */
  planLab: PlanLab
  /**
   * A Business cafe with its stamp card on (stamp-card.test.ts, D346) and nothing else: 10 stamps, "Coffee"
   * gives one, a free drink up to $3.50. "Stamp Latte" $3.00, "Big Mocha" $4.50; "Plain Bun" gives none.
   * Each test collects as its own customer.
   */
  stampHouse: SmallCafe & { collectors: SeedCustomer[] }
  /** A menu long enough to scroll, every item with a photo (D314). Its files aren't stored: a test answers `/media/**` itself. */
  photoLab: { slug: string }
  /**
   * A cafe for Explore's branch tests (D275 step E4, explore-branches.test.ts) and nothing else:
   * `/c/tuk-trail`, two branches open around the clock about a kilometre apart, each with a pin and
   * a layout published in Explore, and one item on the menu.
   */
  exploreTrail: { slug: string, name: string, marketId: string, riverId: string, itemName: string }
}

/** A cafe with one branch open around the clock, one item and an owner of its own. */
export interface SmallCafe { id: string, slug: string, name: string, branchId: string, itemName: string, owner: SeedCustomer }

/** `branchId` was added first, `secondBranchId` last (with a table); `first` works at the first branch, `last` at both. */
export interface PlanLab extends SmallCafe { secondBranchId: string, secondTableToken: string, first: SeedCustomer, last: SeedCustomer }

export interface SeedCustomer {
  name: string
  email: string
  password: string
}

const CUSTOMERS: ShopSeed['customers'] = {
  verified: { name: 'Dara Sok', email: 'dara@example.com', password: 'long-enough-password-1' },
  unverified: { name: 'Sokha Chan', email: 'sokha@example.com', password: 'long-enough-password-2' },
  reset: { name: 'Vanna Kim', email: 'vanna@example.com', password: 'long-enough-password-3' },
  shopperA: { name: 'Bopha Lim', email: 'bopha@example.com', password: 'long-enough-password-4' },
  shopperB: { name: 'Chenda Ou', email: 'chenda@example.com', password: 'long-enough-password-5' },
  shopperC: { name: 'Rith Men', email: 'rith@example.com', password: 'long-enough-password-6' },
  shopperUnverified: { name: 'Nary Heng', email: 'nary@example.com', password: 'long-enough-password-7' },
  apiUnverified: { name: 'Mealea Chea', email: 'mealea@example.com', password: 'long-enough-password-8' },
  counterCustomer: { name: 'Pisey Ly', email: 'pisey@example.com', password: 'long-enough-password-9' },
  // The counter app's tests (6.3b) place orders as these two (2 unpaid at most each).
  counterShopperA: { name: 'Sreyneang Heng', email: 'sreyneang@example.com', password: 'long-enough-password-11' },
  counterShopperB: { name: 'Kimheng Sok', email: 'kimheng@example.com', password: 'long-enough-password-12' },
  // Tracking's API tests (6.5a) list and cancel this customer's orders.
  tracker: { name: 'Ratha Pen', email: 'ratha@example.com', password: 'long-enough-password-13' },
  // The tracking pages' tests (6.5b) follow, cancel and list these customers' orders.
  followerA: { name: 'Sophal Chea', email: 'sophal@example.com', password: 'long-enough-password-14' },
  followerB: { name: 'Leakena Tan', email: 'leakena@example.com', password: 'long-enough-password-15' },
  followerC: { name: 'Visal Ung', email: 'visal@example.com', password: 'long-enough-password-16' },
  // Follows an order while the connection drops (shop-tracking.test.ts, D150).
  followerD: { name: 'Rotha Mao', email: 'rotha@example.com', password: 'long-enough-password-40' },
  /** Places the order the counter's accessibility check reads (accessibility.test.ts). */
  a11yGuest: { name: 'Kosal Ly', email: 'kosal@example.com', password: 'long-enough-password-41' },
  // The release check (10.5): signs in from a table's QR link and places a dine-in order.
  tableGuest: { name: 'Chanthy Nob', email: 'chanthy@example.com', password: 'long-enough-password-17' },
  // Two cafes (D141): orders at Brown Bean, checked to stay out of NUK Cafe's.
  cafeHopper: { name: 'Malis Prum', email: 'malis@example.com', password: 'long-enough-password-18' },
  // Orders as a guest, then signs in: the guest's order moves to this account (D156).
  guestLinker: { name: 'Dalin Hor', email: 'dalin@example.com', password: 'long-enough-password-42' },
  /** Only browses (request-budget-shop.test.ts): no orders, so nothing polls and the counts hold. */
  budgetShopper: { name: 'Narin Pech', email: 'narin@example.com', password: 'long-enough-password-43' },
  /** Deletes their account (shop-account.test.ts, D237): no other test may sign in as them. */
  leaver: { name: 'Kanha Leav', email: 'kanha@example.com', password: 'long-enough-password-47' },
  /** Asks for a cafe (platform-home.test.ts, D288), then withdraws: no other test may sign in as them. */
  applicant: { name: 'Thida Nhem', email: 'thida@example.com', password: 'long-enough-password-52' },
  // Not a customer: Brown Bean's second owner, who signs in at NUK Cafe's admin by mistake (T2c, D144).
  beanOwner: { name: 'Bea Brown', email: 'bea@brown-bean.example', password: 'long-enough-password-19' },
  // Not a customer: Layout Lab's owner, who draws its shop layout (shop-designer.test.ts, D273).
  layoutOwner: { name: 'Lina Lay', email: 'lina@layout-lab.example', password: 'long-enough-password-51' },
  // Not a customer: the counter's cashier (step 6.3), staff at Riverside.
  cashier: { name: 'Sophea Keo', email: 'sophea@example.com', password: 'long-enough-password-10' },
  // Not a customer: staff at Riverside still on the temporary password an admin gave them, who
  // signs in on the store (shop-account.test.ts).
  temporaryStaff: { name: 'Davy Sam', email: 'davy@example.com', password: 'long-enough-password-44' },
  // Not a customer: Riverside's manager, with the counter's Manage tools (manager-tools.test.ts, D198).
  manager: { name: 'Mony Chan', email: 'mony@example.com', password: 'long-enough-password-45' },
  // Not a customer: Zulu Pop-up's manager, who pauses its online orders (pause-orders.test.ts, D199).
  popupManager: { name: 'Rina Sok', email: 'rina@example.com', password: 'long-enough-password-46' },
  // Not a customer: staff at Riverside who turns two-step sign-in on and off (two-factor.test.ts,
  // D242): no other test may sign in as them.
  twoStepCashier: { name: 'Bunna Phan', email: 'bunna@example.com', password: 'long-enough-password-48' },
}

async function addBranch(db: Db, name: string, tenantId = TEST_TENANT, id: string = crypto.randomUUID()) {
  await insertBranch(db, { id, name, timezone: 'Asia/Phnom_Penh', tenantId })
  return id
}

const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 }))

/** A WebP's header with its size: the server reads no more of it (D158). */
function webpHeader(width: number, height: number) {
  const size = (value: number) => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255]
  return { type: 'image/webp', data: new Uint8Array([...Buffer.from('RIFF\0\0\0\0WEBPVP8X\n\0\0\0\0\0\0\0', 'latin1'), ...size(width - 1), ...size(height - 1), ...Array.from<number>({ length: 32 }).fill(0)]) }
}

/** Two Doors (D315): its test adds a branch before this one by name, and archives this one. */
const seedTwoDoors = (db: Db): Promise<ShopSeed['twoDoors']> =>
  seedSmallCafe(db, { id: 'tenant-7', slug: 'two-doors', name: 'Two Doors' }, 'owner@two-doors.example', 'Doorstep Latte')

async function seedSmallCafe(db: Db, cafe: { id: string, slug: string, name: string }, ownerEmail: string, itemName: string) {
  await ensureTenant(db, cafe.id, cafe.slug)
  await db.update(organization).set({ name: cafe.name }).where(eq(organization.id, cafe.id))
  const owner = await createAdmin(db, ownerEmail, cafe.id)
  const actor: Actor = { userId: owner.userId, tenantId: cafe.id, role: 'owner' }
  const branchId = await addBranch(db, 'Bean Street', cafe.id)
  await updateBranchSettings(db, actor, branchId, { version: 1, hours: ALL_DAY })
  const category = await createCategory(db, actor, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, actor, { categoryId: category.id, name: itemName, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  await publishItem(db, actor, draft.id, { version: draft.version })
  return { ...cafe, branchId, itemName, categoryId: category.id }
}

/** The owners of the two cafes above, who sign in at their counter and admin. */
const MOVING_OWNER: SeedCustomer = { name: 'Mara Vann', email: 'mara@moving-cafe.example', password: 'long-enough-password-53' }
const RESTING_OWNER: SeedCustomer = { name: 'Reth Som', email: 'reth@resting-cafe.example', password: 'long-enough-password-54' }

/**
 * Plan Lab (D328): two branches, two staff and two owners, so on Free (1 branch, 2 staff, one owner not
 * counted) the second branch and the last person are locked. The days they were added are set here:
 * rows made in the same millisecond would be ordered by their random ids.
 */
async function seedPlanLab(db: Db, auth: ReturnType<typeof createTestAuth>, qr: { secret: string, baseUrl: string }): Promise<PlanLab> {
  const cafe = await seedSmallCafe(db, { id: 'tenant-10', slug: 'plan-lab', name: 'Plan Lab' }, 'owner@plan-lab.example', 'Ledger Latte')
  await setPlan(db, 'business', { tenantId: cafe.id })
  const people = {
    owner: { name: 'Thida Prak', email: 'thida@plan-lab.example', password: 'long-enough-password-60' },
    first: { name: 'Samnang Early', email: 'samnang@plan-lab.example', password: 'long-enough-password-61' },
    last: { name: 'Borey Late', email: 'borey@plan-lab.example', password: 'long-enough-password-62' },
  }
  const ids: Record<string, string> = {}
  for (const person of Object.values(people)) {
    const { user: added } = await auth.api.signUpEmail({ body: person })
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, added.id))
    ids[person.email] = added.id
  }
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: cafe.id, userId: ids[people.owner.email]!, role: 'owner', createdAt: new Date('2026-01-01') })
  const actor: Actor = { userId: ids[people.owner.email]!, tenantId: cafe.id, role: 'owner' }
  const secondBranchId = await addBranch(db, 'Second Street', cafe.id)
  await updateBranchSettings(db, actor, secondBranchId, { version: 1, hours: ALL_DAY })
  await db.update(branches).set({ createdAt: new Date('2026-01-01') }).where(eq(branches.id, cafe.branchId))
  const table = await createTable(db, actor, secondBranchId, { label: 'S1', area: null, seats: 2 }, qr)
  for (const [person, branchIds, day] of [[people.first, [cafe.branchId], '2026-01-02'], [people.last, [cafe.branchId, secondBranchId], '2026-01-03']] as const) {
    await createStaff(db, actor, { name: person.name, email: person.email, admin: false, memberships: branchIds.map(branchId => ({ branchId, role: 'staff' as const })) }, crypto.randomUUID())
    await db.update(member).set({ createdAt: new Date(day) }).where(and(eq(member.organizationId, cafe.id), eq(member.userId, ids[person.email]!)))
  }
  return { ...cafe, ...people, secondBranchId, secondTableToken: tokenOf(table.qrUrl) }
}

async function seedStampHouse(db: Db, auth: ReturnType<typeof createTestAuth>): Promise<ShopSeed['stampHouse']> {
  const { categoryId, ...cafe } = await seedSmallCafe(db, { id: 'tenant-11', slug: 'stamp-house', name: 'Stamp House' }, 'owner@stamp-house.example', 'Stamp Latte')
  await setPlan(db, 'business', { tenantId: cafe.id })
  const owner = { name: 'Sokun Stamp', email: 'sokun@stamp-house.example', password: 'long-enough-password-70' }
  const collectors = Array.from({ length: 8 }, (_, index) => ({ name: `Collector ${index + 1}`, email: `collector-${index + 1}@example.com`, password: `long-enough-password-7${index + 1}` }))
  for (const person of [owner, ...collectors]) {
    await auth.api.signUpEmail({ body: person })
    await db.update(user).set({ emailVerified: true }).where(eq(user.email, person.email))
  }
  const [added] = await db.select({ id: user.id }).from(user).where(eq(user.email, owner.email))
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: cafe.id, userId: added!.id, role: 'owner', createdAt: new Date() })
  const actor: Actor = { userId: added!.id, tenantId: cafe.id, role: 'owner' }
  const bakery = await createCategory(db, actor, { name: 'Bakery', description: '', parentId: null, availabilityRuleIds: [] })
  for (const [name, priceMinor, category] of [['Big Mocha', 450, categoryId], ['Plain Bun', 200, bakery.id]] as const) {
    const draft = await createItem(db, actor, { categoryId: category, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    await publishItem(db, actor, draft.id, { version: draft.version })
  }
  await updateStampCard(db, actor, { version: 0, enabled: true, goal: 10, categoryIds: [categoryId], maxValueMinor: 350 })
  return { ...cafe, owner, collectors }
}

/** Photo Lab (D314): 30 items, then 10 in a second category, so a jump passes photos far from both ends. */
async function seedPhotoLab(db: Db): Promise<ShopSeed['photoLab']> {
  const cafe = { id: 'tenant-6', slug: 'photo-lab', name: 'Photo Lab' }
  await ensureTenant(db, cafe.id, cafe.slug)
  await db.update(organization).set({ name: cafe.name }).where(eq(organization.id, cafe.id))
  const owner = await createAdmin(db, 'owner@photo-lab.example', cafe.id)
  const actor: Actor = { userId: owner.userId, tenantId: cafe.id, role: 'owner' }
  const branchId = await addBranch(db, 'Photo Room', cafe.id)
  await updateBranchSettings(db, actor, branchId, { version: 1, hours: ALL_DAY })
  const noFiles = { put: async () => {}, del: async () => {} }
  const view = { zoom: 1, x: 0.5, y: 0.5, adjusted: false }
  for (const [name, count] of [['Drinks', 30], ['Food', 10]] as const) {
    const category = await createCategory(db, actor, { name, description: '', parentId: null, availabilityRuleIds: [] })
    for (let n = 1; n <= count; n++) {
      const photo = await uploadPhoto(db, noFiles, actor, {
        source: webpHeader(1600, 1200), card: webpHeader(480, 480), detail: webpHeader(1200, 900), detailSmall: webpHeader(600, 450),
        placeholder: 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4IAYAAAAwAQCdASo=', edit: { focus: { x: 0.5, y: 0.5 }, card: view, detail: view, fill: '#7a4b2a' },
      })
      const draft = await createItem(db, actor, { categoryId: category.id, name: `${name} ${n}`, description: '', imageId: photo.id, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
      await publishItem(db, actor, draft.id, { version: draft.version })
    }
  }
  return { slug: cafe.slug }
}

/** Layout Lab (D273): a cafe of its own, so the designer's saves race no other file's. */
async function seedLayoutLab(db: Db, qr: { secret: string, baseUrl: string }): Promise<ShopSeed['layoutLab']> {
  const cafe = { id: 'tenant-4', slug: 'layout-lab', name: 'Layout Lab' }
  await ensureTenant(db, cafe.id, cafe.slug)
  await setPlan(db, 'business', { tenantId: cafe.id })
  await db.update(organization).set({ name: cafe.name }).where(eq(organization.id, cafe.id))
  const owner = await createAdmin(db, 'owner@layout-lab.example', cafe.id)
  const actor: Actor = { userId: owner.userId, tenantId: cafe.id, role: 'owner' }
  const branchId = await addBranch(db, 'Lab Floor', cafe.id)
  const annexBranchId = await addBranch(db, 'Lab Annex', cafe.id)
  for (const [label, seats] of [['L1', 4], ['L2', 2], ['L3', 2]] as const) await createTable(db, actor, branchId, { label, area: null, seats }, qr)
  await createTable(db, actor, annexBranchId, { label: 'A1', area: null, seats: 2 }, qr)
  return { slug: cafe.slug, branchId, annexBranchId }
}

/** A shop drawing with its street door, the counter facing it and one table, published in Explore (written as before contract v2, D282, and upgraded). */
function exploreLayout(tableId: string) {
  return fromV1({
    floors: [{
      id: 'ground', name: 'Ground', height: 320, hasRoof: true,
      outline: [{ x: 0, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 1000 }, { x: 0, y: 1000 }],
      edges: [
        { kind: 'wall' as const, openings: [] },
        { kind: 'wall' as const, openings: [] },
        { kind: 'wall' as const, openings: [{ id: 'front-door', kind: 'door' as const, offset: 330, width: 140 }] },
        { kind: 'wall' as const, openings: [] },
      ],
      walls: [],
      items: [{ id: 'counter', kind: 'service-counter' as const, x: 560, y: 180, rotation: 0, width: 320, depth: 70, finishes: {} }],
    }],
    placements: [{ tableId, floorId: 'ground', x: 250, y: 700, rotation: 0, width: 80, depth: 80, lookId: 'round-cafe' }],
    scene: { preset: 'neighborhood-lane' as const, entrance: 'front-door', explore: true },
  })
}

/** Tuk Trail (D275 step E4): two branches in Explore, so a ride crosses a gateway between them. */
async function seedExploreTrail(db: Db, qr: { secret: string, baseUrl: string }): Promise<ShopSeed['exploreTrail']> {
  const cafe = { id: 'tenant-5', slug: 'tuk-trail', name: 'Tuk Trail' }
  await ensureTenant(db, cafe.id, cafe.slug)
  await setPlan(db, 'business', { tenantId: cafe.id })
  await db.update(organization).set({ name: cafe.name }).where(eq(organization.id, cafe.id))
  const owner = await createAdmin(db, 'owner@tuk-trail.example', cafe.id)
  const actor: Actor = { userId: owner.userId, tenantId: cafe.id, role: 'owner' }
  // Explore seeds its street props from the branch id. Keep the pickup approach repeatable.
  const branches = [
    { id: '10000000-0000-4000-8000-000000000001', name: 'Old Market', latitude: 11.5696, longitude: 104.9210 },
    { id: '10000000-0000-4000-8000-000000000002', name: 'Riverwalk', latitude: 11.5720, longitude: 104.9300 },
  ]
  const ids: string[] = []
  for (const { id, name, latitude, longitude } of branches) {
    const branchId = await addBranch(db, name, cafe.id, id)
    await updateBranchSettings(db, actor, branchId, { version: 1, hours: ALL_DAY, latitude, longitude })
    const table = await createTable(db, actor, branchId, { label: 'X1', area: null, seats: 2 }, qr)
    await saveLayout(db, actor, branchId, { version: 0, layout: exploreLayout(table.id) })
    ids.push(branchId)
  }
  const category = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
  const itemName = 'Trail Iced Coffee'
  const draft = await createItem(db, actor, { categoryId: category.id, name: itemName, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  await publishItem(db, actor, draft.id, { version: draft.version })
  return { slug: cafe.slug, name: cafe.name, marketId: ids[0]!, riverId: ids[1]!, itemName }
}

/** Brown Bean (D141): its own owner, branch, menu and table, nothing shared with NUK Cafe. */
async function seedSecondCafe(db: Db, qr: { secret: string, baseUrl: string }): Promise<ShopSeed['secondCafe']> {
  const cafe = { id: '00000000-0000-4000-8000-000000000002', slug: 'brown-bean', name: 'Brown Bean' }
  await ensureTenant(db, cafe.id, cafe.slug)
  await setPlan(db, 'business', { tenantId: cafe.id })
  await db.update(organization).set({ name: cafe.name }).where(eq(organization.id, cafe.id))
  const owner = await createAdmin(db, 'owner@brown-bean.example', cafe.id)
  const actor: Actor = { userId: owner.userId, tenantId: cafe.id, role: 'owner' }
  const branchId = await addBranch(db, 'Bean Street', cafe.id)
  await updateBranchSettings(db, actor, branchId, { version: 1, hours: ALL_DAY })
  const category = await createCategory(db, actor, { name: 'Beans', description: '', parentId: null, availabilityRuleIds: [] })
  const itemName = 'Brown Bean Latte'
  const draft = await createItem(db, actor, { categoryId: category.id, name: itemName, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  await publishItem(db, actor, draft.id, { version: draft.version })
  // A promotion running all year on its whole menu (M1, D163): $3.00 → $2.40 for the customer's
  // promotion tests; Brown Bean's other tests read prices from the quote, never write them down.
  const promotion = await createPromotion(db, actor, { name: 'Bean week', description: 'Every drink 20% off.', discount: { kind: 'percent', percent: 20 }, scope: 'menu', itemIds: [], categoryIds: [], branchIds: [], startsOn: '2026-01-01', endsOn: null, posterId: null, publish: true }, crypto.randomUUID())
  const table = await createTable(db, actor, branchId, { label: 'B1', area: null, seats: 2 }, qr)
  return { ...cafe, branchId, itemName, tableToken: tokenOf(table.qrUrl), promotionId: promotion.id }
}

const tokenOf = (qrUrl: string | null) => qrUrl!.split('/').pop()!

export async function seedShop(dbFile: string, qrSecret: string, bakong: { encryptionKey: string, token: string }): Promise<ShopSeed> {
  for (const file of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) {
    if (existsSync(file)) rmSync(file)
  }
  mkdirSync(dirname(dbFile), { recursive: true })
  const client = createClient({ url: `file:${dbFile}` })
  await client.execute('PRAGMA foreign_keys = ON')
  for (const file of migrationFiles()) await applyMigration(client, file)
  const db: Db = drizzle({ client, casing: 'snake_case' })

  // The cafe (a tenant, D134) at NUK Cafe's address, the one the app works in (`nuk`, D140), and its owner.
  await ensureTenant(db, TEST_TENANT, 'nuk')
  // Business (D328), like the other cafes here with a second branch or a paid feature; the rest are on Free.
  await setPlan(db, 'business')
  await db.update(organization).set({ name: 'NUK Cafe' }).where(eq(organization.id, TEST_TENANT))
  // A cafe the platform paused (D142): its pages say so, by name (D143).
  await ensureTenant(db, 'tenant-3', 'quiet-corner')
  await db.update(organization).set({ name: 'Quiet Corner', status: 'suspended', suspendedReason: 'Unpaid invoice' }).where(eq(organization.id, 'tenant-3'))
  const auth = createTestAuth(db)
  const owner = { name: 'Admin', email: 'e2e-admin@example.com', password: 'e2e-owner-test-password' }
  const { user: admin } = await auth.api.signUpEmail({ body: owner })
  await db.update(user).set({ emailVerified: true }).where(eq(user.id, admin.id))
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: TEST_TENANT, userId: admin.id, role: 'owner', createdAt: new Date() })
  const actor: Actor = { userId: admin.id, tenantId: TEST_TENANT, role: 'owner' }
  const openBranchId = await addBranch(db, 'Riverside')
  const closedBranchId = await addBranch(db, 'Zeta Kiosk')
  const popupBranchId = await addBranch(db, 'Zulu Pop-up')

  // Open around the clock, so tests don't depend on the time they run at.
  await updateBranchSettings(db, actor, openBranchId, { version: 1, hours: ALL_DAY })
  await updateBranchSettings(db, actor, popupBranchId, { version: 1, hours: ALL_DAY })

  for (let steps = 0; ; steps++) {
    const state = await loadSampleMenuStep(db, actor, { size: 'standard' }, 'E2E')
    if (state.menu.run?.finished) break
    if (steps > 100) throw new Error('The sample menu never finished loading')
  }

  const qr = { secret: qrSecret, baseUrl: 'http://e2e.local' }
  const openTable = await createTable(db, actor, openBranchId, { label: 'T01', area: 'Main floor', seats: 4 }, qr)
  const closedTable = await createTable(db, actor, closedBranchId, { label: 'K01', area: null, seats: 2 }, qr)
  const spareTable = await createTable(db, actor, openBranchId, { label: 'T02', area: 'Main floor', seats: 2 }, qr)
  const secondCafe = await seedSecondCafe(db, qr)
  const layoutLab = await seedLayoutLab(db, qr)
  const photoLab = await seedPhotoLab(db)
  const twoDoors = await seedTwoDoors(db)
  // Its test adds a second branch, which Free would lock (D328).
  await setPlan(db, 'business', { tenantId: twoDoors.id })
  const exploreTrail = await seedExploreTrail(db, qr)
  const movingCafe = { ...await seedSmallCafe(db, { id: 'tenant-8', slug: 'moving-cafe', name: 'Moving Cafe' }, 'owner@moving-cafe.example', 'Suitcase Latte'), owner: MOVING_OWNER }
  const restingCafe = { ...await seedSmallCafe(db, { id: 'tenant-9', slug: 'resting-cafe', name: 'Resting Cafe' }, 'owner@resting-cafe.example', 'Siesta Latte'), owner: RESTING_OWNER }
  // NUK Cafe's own Bakong token (T2d, D148), sealed with the e2e server's key: its counter checks
  // KHQRs with the stand-in for Bakong. Brown Bean has none.
  await saveBakongToken(db, actor, { version: 0, token: bakong.token }, { apiUrl: '', encryptionKey: bakong.encryptionKey })
  // Created as a visitor would (hashed password, customer profile, a queued verification email), but
  // without the breached-password lookup (an external API). Their queued emails carry test links.
  for (const customer of Object.values(CUSTOMERS)) await auth.api.signUpEmail({ body: customer })
  for (const customer of [CUSTOMERS.verified, CUSTOMERS.reset, CUSTOMERS.shopperA, CUSTOMERS.shopperB, CUSTOMERS.shopperC, CUSTOMERS.counterCustomer, CUSTOMERS.counterShopperA, CUSTOMERS.counterShopperB, CUSTOMERS.tracker, CUSTOMERS.followerA, CUSTOMERS.followerB, CUSTOMERS.followerC, CUSTOMERS.followerD, CUSTOMERS.a11yGuest, CUSTOMERS.tableGuest, CUSTOMERS.cafeHopper, CUSTOMERS.guestLinker, CUSTOMERS.cashier, CUSTOMERS.beanOwner, CUSTOMERS.layoutOwner, CUSTOMERS.budgetShopper, CUSTOMERS.leaver, CUSTOMERS.applicant, CUSTOMERS.manager, CUSTOMERS.popupManager, CUSTOMERS.twoStepCashier, CUSTOMERS.temporaryStaff]) {
    await db.update(user).set({ emailVerified: true }).where(eq(user.email, customer.email))
  }
  const planLab = await seedPlanLab(db, auth, qr)
  const stampHouse = await seedStampHouse(db, auth)
  // An existing account keeps its password when it's given branch access (D49).
  await createStaff(db, actor, { name: CUSTOMERS.cashier.name, email: CUSTOMERS.cashier.email, admin: false, memberships: [{ branchId: openBranchId, role: 'staff' }] }, crypto.randomUUID())
  await createStaff(db, actor, { name: CUSTOMERS.popupManager.name, email: CUSTOMERS.popupManager.email, admin: false, memberships: [{ branchId: popupBranchId, role: 'manager' }] }, crypto.randomUUID())
  await createStaff(db, actor, { name: CUSTOMERS.manager.name, email: CUSTOMERS.manager.email, admin: false, memberships: [{ branchId: openBranchId, role: 'manager' }] }, crypto.randomUUID())
  await createStaff(db, actor, { name: CUSTOMERS.twoStepCashier.name, email: CUSTOMERS.twoStepCashier.email, admin: false, memberships: [{ branchId: openBranchId, role: 'staff' }] }, crypto.randomUUID())
  await createStaff(db, actor, { name: CUSTOMERS.temporaryStaff.name, email: CUSTOMERS.temporaryStaff.email, admin: false, memberships: [{ branchId: openBranchId, role: 'staff' }] }, crypto.randomUUID())
  await db.update(user).set({ mustChangePassword: true }).where(eq(user.email, CUSTOMERS.temporaryStaff.email))
  // Brown Bean's owner too (the platform console adds an existing account so, D142).
  const [bea] = await db.select({ id: user.id }).from(user).where(eq(user.email, CUSTOMERS.beanOwner.email))
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: secondCafe.id, userId: bea!.id, role: 'owner', createdAt: new Date() })
  const [lina] = await db.select({ id: user.id }).from(user).where(eq(user.email, CUSTOMERS.layoutOwner.email))
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: 'tenant-4', userId: lina!.id, role: 'owner', createdAt: new Date() })
  for (const { id, owner: person } of [movingCafe, restingCafe]) {
    const { user: added } = await auth.api.signUpEmail({ body: person })
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, added.id))
    await db.insert(member).values({ id: crypto.randomUUID(), organizationId: id, userId: added.id, role: 'owner', createdAt: new Date() })
  }
  await client.execute('delete from outbox_messages')

  client.close()
  return { dbFile, customers: CUSTOMERS, owner, secondCafe, layoutLab, photoLab, twoDoors, exploreTrail, movingCafe, restingCafe, planLab, stampHouse, spareTableToken: tokenOf(spareTable.qrUrl), openBranchId, closedBranchId, popupBranchId, openTableToken: tokenOf(openTable.qrUrl), closedTableToken: tokenOf(closedTable.qrUrl) }
}
