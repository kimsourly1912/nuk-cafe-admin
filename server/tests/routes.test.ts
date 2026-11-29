import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Deny by default (docs/server/security.md → Checking). The route rules only ask for a session on
// a cafe's `admin/**`: who may use the admin is a role in the tenant, which they can't see (D135).
// So every admin route must call an access helper that checks it; this finds one that forgot.
const ADMIN_HELPERS = ['requirePermission(', 'requireSampleData(', 'requireAssistant(', 'adminSession(']
// A cafe's address names its tenant (D140): every route under `/api/c/<slug>/` resolves it through
// `requireTenant` or a helper that calls it. A route that skipped it would ignore the address.
const TENANT_HELPERS = ['requireTenant(', 'requirePermission(', 'requireBranchPermission(', 'requireCustomer(', 'requireSignedIn(', 'requireSampleData(', 'requireAssistant(']

// The platform console (D142): every route checks the platform role; none acts in a cafe.
const PLATFORM_HELPERS = ['requirePlatformPermission(', 'platformSession(']

const apiDir = fileURLToPath(new URL('../api', import.meta.url))
const cafeDir = join(apiDir, 'c', '[slug]')
const platformDir = join(apiDir, 'platform')
const adminDir = join(cafeDir, 'admin')
const routeFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? routeFiles(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : [])
const calls = (file: string, helpers: string[]) => {
  const source = readFileSync(file, 'utf8')
  return helpers.some(helper => source.includes(helper))
}

describe('admin routes', () => {
  const files = routeFiles(adminDir)

  it('are found', () => {
    expect(files.length).toBeGreaterThan(50)
  })

  it.each(files.map(file => [file.slice(adminDir.length + 1), file]))('%s checks access', (_name, file) => {
    expect(calls(file, ADMIN_HELPERS)).toBe(true)
  })
})

describe('cafe routes (D140)', () => {
  const files = routeFiles(cafeDir)

  it('are every admin, counter, shop and public route', () => {
    expect(readdirSync(cafeDir).sort()).toEqual(['admin', 'counter', 'public', 'shop'])
    expect(files.length).toBeGreaterThan(70)
  })

  it.each(files.map(file => [file.slice(cafeDir.length + 1), file]))('%s resolves the cafe from its address', (_name, file) => {
    expect(calls(file, TENANT_HELPERS)).toBe(true)
  })

  it('routes outside a cafe\'s address never act in one', () => {
    const global = routeFiles(apiDir).filter(file => !file.startsWith(cafeDir) && !file.startsWith(platformDir))
    // Forward slashes on every OS: Windows paths use `\`.
    expect(global.map(file => file.slice(apiDir.length + 1).replaceAll('\\', '/')).sort()).toEqual(['[...].ts', 'account/providers.get.ts', 'cafes/[slug].get.ts', 'client-errors.post.ts', 'health.get.ts', 'me/cafe-requests/[requestId]/withdraw.post.ts', 'me/cafe-requests/index.get.ts', 'me/cafe-requests/index.post.ts', 'me/cafe-requests/slug-availability.get.ts', 'me/cafes.get.ts', 'me/confirm.post.ts', 'me/delete-account.post.ts', 'me/keep-signed-in.post.ts', 'me/sessions.get.ts', 'password-ranges/[prefix].get.ts', 'tables/[token].get.ts', 'webhooks/telegram.post.ts'])
    expect(global.filter(file => calls(file, TENANT_HELPERS))).toEqual([])
  })
})

// Session length by role (D243): a workspace's routes (a cafe's admin and counter, the platform
// console) read the session only through `workspaceSession`, directly or in a helper that calls it,
// so a session older than a day from sign-in is refused everywhere there.
describe('workspace routes keep the day limit (D243)', () => {
  const WORKSPACE_HELPERS = ['requirePermission(', 'requireBranchPermission(', 'requirePlatformPermission(', 'requireSampleData(', 'requireAssistant(', 'workspaceSession(']
  const files = [...routeFiles(adminDir), ...routeFiles(join(cafeDir, 'counter')), ...routeFiles(platformDir)]
  const name = (file: string) => file.slice(apiDir.length + 1).replaceAll('\\', '/')

  it.each(files.map(file => [name(file), file]))('%s reads the session through the workspace check', (_name, file) => {
    expect(calls(file, WORKSPACE_HELPERS)).toBe(true)
    expect(calls(file, ['getUserSession('])).toBe(false)
  })
})

// The counter (D101, D198): a branch's routes check the caller's role at the branch in the path,
// never a tenant-wide permission (which members don't have, and which would ignore the branch).
describe('counter routes', () => {
  const branchDir = join(cafeDir, 'counter', '[branchId]')
  const files = routeFiles(branchDir)
  const name = (file: string) => file.slice(branchDir.length + 1).replaceAll('\\', '/')

  it.each(files.map(file => [name(file), file]))('%s checks the role at the path\'s branch', (_name, file) => {
    expect(calls(file, ['requireBranchPermission('])).toBe(true)
    expect(calls(file, ['requirePermission('])).toBe(false)
  })

  it('give managers their tools with their own permissions, and the branch from the path (D198)', () => {
    const tools = files.filter(file => /^(tables|reports)\//.test(name(file)))
    expect(tools.map(name).sort()).toEqual([
      'reports/branches.get.ts', 'reports/items.get.ts', 'reports/orders/[orderId].get.ts', 'reports/orders/index.get.ts', 'reports/summary.get.ts',
      'tables/[tableId].patch.ts', 'tables/[tableId]/archive.post.ts', 'tables/[tableId]/restore.post.ts', 'tables/[tableId]/rotate-qr.post.ts', 'tables/index.get.ts', 'tables/index.post.ts',
    ])
    for (const file of tools) {
      const source = readFileSync(file, 'utf8')
      const reports = name(file).startsWith('reports/')
      expect(source.includes(reports ? '{ report: [\'read\'] }' : '{ table: [')).toBe(true)
      // A report query's branch is the path's, whatever the query says; a detail is scoped to it.
      if (reports && name(file) !== 'reports/branches.get.ts') expect(source.includes('{ branchId }')).toBe(true)
    }
  })
})

describe('platform routes (D142)', () => {
  const files = routeFiles(platformDir)

  it('are found', () => {
    expect(files.length).toBeGreaterThanOrEqual(7)
  })

  it.each(files.map(file => [file.slice(platformDir.length + 1), file]))('%s checks the platform role and acts in no cafe', (_name, file) => {
    expect(calls(file, PLATFORM_HELPERS)).toBe(true)
    expect(calls(file, TENANT_HELPERS)).toBe(false)
  })
})

// Nitro 2 on Cloudflare Workers forwards a request body only for POST, PUT and PATCH
// (`requestHasBody`), so a DELETE's body is empty on staging and production while Node keeps it:
// a delete read its version from the body and failed only when deployed (D200). Deletes name
// their version in the query.
describe('DELETE routes (D200)', () => {
  const deletes = routeFiles(apiDir).filter(file => file.endsWith('.delete.ts'))

  it('are found', () => {
    expect(deletes.length).toBeGreaterThan(5)
  })

  it.each(deletes.map(file => [file.slice(apiDir.length + 1), file]))('%s reads no body', (_name, file) => {
    const source = readFileSync(file, 'utf8')
    expect(source).not.toMatch(/readValidBody|readBody|readRawBody|readLimitedBody|readMultipart/)
  })
})

// Dangerous changes ask for the password again (D246): each of these routes calls the check after
// its permission check. Staff create asks only when it gives admin; the access change, in the
// service, only when it gives admin to someone who isn't one (staff.service.test.ts).
describe('dangerous changes need a fresh confirmation (D246)', () => {
  const DANGEROUS = [
    'c/[slug]/admin/khqr/index.put.ts',
    'c/[slug]/admin/khqr/token.put.ts',
    'c/[slug]/admin/khqr/token.delete.ts',
    'c/[slug]/admin/staff/index.post.ts',
    'c/[slug]/admin/staff/[userId].patch.ts',
    'platform/tenants/[tenantId]/owners/index.post.ts',
    'platform/tenants/[tenantId]/owners/[userId]/remove.post.ts',
    'platform/tenants/[tenantId]/owners/[userId]/transfer.post.ts',
    // Removes a protection from someone's account (QA1, D247).
    'platform/accounts/[userId]/two-factor-off.post.ts',
  ]

  it.each(DANGEROUS)('%s asks for it after the permission check', (route) => {
    const source = readFileSync(join(apiDir, route), 'utf8')
    const permission = Math.max(source.indexOf('requirePermission('), source.indexOf('requirePlatformPermission('))
    const confirmation = source.indexOf('requireConfirmation(event)')
    expect(permission).toBeGreaterThan(-1)
    expect(confirmation).toBeGreaterThan(permission)
  })

  it('every route that changes KHQR settings or a cafe\'s owners is in the list', () => {
    const name = (file: string) => file.slice(apiDir.length + 1).replaceAll('\\', '/')
    const writes = routeFiles(apiDir).map(name).filter(route => /\/(khqr\/(index\.put|token\.(put|delete))|owners\/.+\.post)\.ts$/.test(route) && !route.includes('/counter/'))
    expect(writes.sort()).toEqual(DANGEROUS.filter(route => /khqr|owners/.test(route)).sort())
  })
})

// "Last active here" (D248): each workspace's `/me` records the visit, after letting the person in.
describe('the workspaces record a visit for the Staff page (D248)', () => {
  it.each(['c/[slug]/admin/me.get.ts', 'c/[slug]/counter/me.get.ts'])('%s records it after the session check', (route) => {
    const source = readFileSync(join(apiDir, route), 'utf8')
    const check = Math.max(source.indexOf('adminSession('), source.indexOf('counterSession('))
    const record = source.indexOf('recordWorkspaceVisit(')
    expect(check).toBeGreaterThan(-1)
    expect(record).toBeGreaterThan(check)
  })

  it('a platform support visit to the admin isn\'t recorded as the cafe\'s staff', () => {
    const source = readFileSync(join(apiDir, 'c/[slug]/admin/me.get.ts'), 'utf8')
    expect(source.indexOf('recordWorkspaceVisit(')).toBeLessThan(source.indexOf('supportSession('))
  })
})
