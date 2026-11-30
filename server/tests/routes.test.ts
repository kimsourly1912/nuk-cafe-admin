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

// The platform console's routes, the public surface and the account's routes are contract
// procedures now (D291): their access checks are in server/tests/api-contract.test.ts.

const apiDir = fileURLToPath(new URL('../api', import.meta.url))
const cafeDir = join(apiDir, 'c', '[slug]')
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
    // The scan finds files; how many shrinks as the admin moves to the contract (D291).
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files.map(file => [file.slice(adminDir.length + 1), file]))('%s checks access', (_name, file) => {
    expect(calls(file, ADMIN_HELPERS)).toBe(true)
  })
})

describe('cafe routes (D140)', () => {
  const files = routeFiles(cafeDir)

  it('are every admin route (public, shop and counter are in the contract, D291)', () => {
    expect(readdirSync(cafeDir).sort()).toEqual(['admin'])
    // The scan finds files; how many shrinks as the admin moves to the contract (D291).
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files.map(file => [file.slice(cafeDir.length + 1), file]))('%s resolves the cafe from its address', (_name, file) => {
    expect(calls(file, TENANT_HELPERS)).toBe(true)
  })

  it('routes outside a cafe\'s address never act in one', () => {
    const global = routeFiles(apiDir).filter(file => !file.startsWith(cafeDir))
    // Forward slashes on every OS: Windows paths use `\`.
    expect(global.map(file => file.slice(apiDir.length + 1).replaceAll('\\', '/')).sort()).toEqual(['[...].ts', 'client-errors.post.ts', 'docs.get.ts', 'health.get.ts', 'openapi.json.get.ts', 'webhooks/telegram.post.ts'])
    expect(global.filter(file => calls(file, TENANT_HELPERS))).toEqual([])
  })
})

// Session length by role (D243): a workspace's routes (a cafe's admin and counter; the platform
// console's procedures in api-contract.test.ts) read the session only through `workspaceSession`, directly or in a helper that calls it,
// so a session older than a day from sign-in is refused everywhere there.
describe('workspace routes keep the day limit (D243)', () => {
  const WORKSPACE_HELPERS = ['requirePermission(', 'requireBranchPermission(', 'requirePlatformPermission(', 'requireSampleData(', 'requireAssistant(', 'workspaceSession(']
  const files = [...routeFiles(adminDir)]
  const name = (file: string) => file.slice(apiDir.length + 1).replaceAll('\\', '/')

  it.each(files.map(file => [name(file), file]))('%s reads the session through the workspace check', (_name, file) => {
    expect(calls(file, WORKSPACE_HELPERS)).toBe(true)
    expect(calls(file, ['getUserSession('])).toBe(false)
  })
})

// The counter (D101, D198): a branch's routes check the caller's role at the branch in the path,
// never a tenant-wide permission (which members don't have, and which would ignore the branch).
// The counter's routes (D101, D198) are contract procedures: api-contract.test.ts checks them.

// Nitro 2 on Cloudflare Workers forwards a request body only for POST, PUT and PATCH
// (`requestHasBody`), so a DELETE's body is empty on staging and production while Node keeps it:
// a delete read its version from the body and failed only when deployed (D200). Deletes name
// their version in the query.
describe('DELETE routes (D200)', () => {
  // None is left (the contract's deletes are checked in api-contract.test.ts); a new one reads no body.
  it('read no body', () => {
    const deletes = routeFiles(apiDir).filter(file => file.endsWith('.delete.ts'))
    expect(deletes.filter(file => /readValidBody|readBody|readRawBody|readLimitedBody|readMultipart/.test(readFileSync(file, 'utf8')))).toEqual([])
  })
})

// Dangerous changes ask for the password again (D246): every one is a procedure now
// (api-contract.test.ts, `DANGEROUS`).

// "Last active here" (D248): the workspaces' `/me` checks are procedures: api-contract.test.ts.
